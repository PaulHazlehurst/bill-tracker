// SERVER-ONLY. Keeps Maryland General Assembly bills current.
//
// Each run (hourly on weekdays, see app/api/cron/hourly):
//   1. One LegiScan lookup fetches the whole session's bill list with a
//      fingerprint per bill. Changed rows are saved to md_bills (this is
//      what Maryland search reads).
//   2. Tracked Maryland bills whose fingerprint moved are fetched in full
//      (one lookup each) and compared with what we had, which produces the
//      same kind of events as federal bills: new actions, stage changes,
//      newly scheduled hearings, new text and fiscal notes.

import { mapLimit, chunk, type deadline } from "@/lib/batch";
import { getLegiscanBill, getMarylandMasterList, legiscanConfigured } from "@/lib/legiscan-api";
import { marylandBillRow, marylandChanges, parseMarylandBillId, parseMasterList, type MasterListRow } from "@/lib/maryland";
import { insertEventsSafe, writeBillRows } from "@/lib/billRefresh";

type Admin = any;
type Clock = ReturnType<typeof deadline>;

export type MarylandSyncSummary = {
  skipped?: string;
  session?: string | null;
  sessionYear?: number;
  billsInSession?: number;
  indexUpdated?: number;
  tracked?: number;
  refreshed?: number;
  eventsWritten?: number;
  failed?: number;
  errors?: string[];
};

/** Our stored fingerprint for each bill in the session. */
async function storedHashes(admin: Admin, year: number): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await admin.from("md_bills").select("legiscan_bill_id, change_hash").eq("session_year", year).range(from, from + 999);
    if (error) throw new Error(`couldn't read md_bills: ${error.message}. Has database update 0009 been run?`);
    for (const r of (data as any[]) ?? []) out.set(r.legiscan_bill_id, r.change_hash);
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function syncMaryland(admin: Admin, clock: Clock): Promise<MarylandSyncSummary> {
  if (!legiscanConfigured()) return { skipped: "LEGISCAN_API_KEY isn't set" };

  const ml = parseMasterList(await getMarylandMasterList());
  if (!ml) throw new Error("LegiScan returned a Maryland bill list we couldn't read");
  if (ml.session.special) return { skipped: `LegiScan's current Maryland session is a special session (${ml.session.name ?? ml.session.year}); only regular sessions are supported so far` };

  // 1. The session index.
  const known = await storedHashes(admin, ml.session.year);
  const changed = ml.bills.filter((b) => known.get(b.legiscan_bill_id) !== b.change_hash);
  const now = new Date().toISOString();
  for (const rows of chunk(changed, 500)) {
    const { error } = await admin.from("md_bills").upsert(rows.map((r) => ({ ...r, updated_at: now })), { onConflict: "legiscan_bill_id" });
    if (error) throw new Error(`couldn't save Maryland bills: ${error.message}`);
  }

  // 2. Tracked Maryland bills.
  const { data: trackedRows } = await admin.from("tracked_bills").select("bill_id").like("bill_id", "md%");
  const trackedIds = Array.from(new Set(((trackedRows as any[]) ?? []).map((r) => r.bill_id as string)));
  const byId = new Map<string, MasterListRow>(ml.bills.map((b) => [b.bill_id, b]));
  const stored = new Map<string, any>();
  for (const ids of chunk(trackedIds, 100)) {
    const { data } = await admin.from("bills").select("id, raw_snapshot").in("id", ids);
    for (const r of (data as any[]) ?? []) stored.set(r.id, r.raw_snapshot);
  }
  // Only this session's bills can change; last year's are finished.
  const due = trackedIds.filter((id) => {
    const entry = byId.get(id);
    return entry && stored.get(id)?.change_hash !== entry.change_hash;
  });

  let refreshed = 0;
  let eventsWritten = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const group of chunk(due, 8)) {
    if (clock.remainingMs() < 6_000) break;
    const outcomes = await mapLimit(group, 4, async (id) => {
      try {
        const raw = await getLegiscanBill(byId.get(id)!.legiscan_bill_id);
        const before = stored.get(id) ?? null;
        return { id, row: marylandBillRow(id, raw), events: marylandChanges(id, before, raw) };
      } catch (err: any) {
        return { id, error: String(err?.message ?? err) };
      }
    });
    const rows: Record<string, unknown>[] = [];
    const events: any[] = [];
    for (const o of outcomes) {
      if ("error" in o) {
        failed++;
        if (errors.length < 5) errors.push(`${o.id}: ${o.error}`);
        continue;
      }
      refreshed++;
      rows.push({ ...o.row, next_poll_at: new Date(Date.now() + 86_400_000).toISOString(), poll_priority: "normal" });
      events.push(...o.events);
    }
    await writeBillRows(admin, rows);
    const { error } = await insertEventsSafe(admin, events);
    if (error) console.error("maryland: event insert failed", error);
    else eventsWritten += events.length;
  }

  return {
    session: ml.session.name,
    sessionYear: ml.session.year,
    billsInSession: ml.bills.length,
    indexUpdated: changed.length,
    tracked: trackedIds.length,
    refreshed,
    eventsWritten,
    failed,
    errors,
  };
}

/** Fetches a Maryland bill for the first time (tracking it, or opening it). */
export async function buildMarylandBillRow(admin: Admin, billId: string): Promise<Record<string, unknown>> {
  if (!parseMarylandBillId(billId)) throw new Error("That isn't a Maryland bill number.");
  if (!legiscanConfigured()) throw new Error("Maryland bills aren't turned on yet (LEGISCAN_API_KEY isn't set).");
  const { data: entry, error } = await admin.from("md_bills").select("legiscan_bill_id").eq("bill_id", billId).maybeSingle();
  if (error) throw new Error("Maryland bills aren't set up yet (database update 0009).");
  if (!entry) throw new Error("That bill isn't in the current Maryland session's list yet. If it was just introduced, try again in an hour.");
  const raw = await getLegiscanBill(entry.legiscan_bill_id);
  return marylandBillRow(billId, raw);
}

/**
 * Re-checks one Maryland bill now ("Check now", or opening a bill nobody
 * tracks). Costs nothing when the session list says it hasn't changed.
 */
export async function refreshMarylandBill(admin: Admin, billId: string, opts: { tracked: boolean }): Promise<{ changed: boolean; events: number; row?: Record<string, unknown> }> {
  const [{ data: bill }, { data: entry }] = await Promise.all([
    admin.from("bills").select("id, raw_snapshot").eq("id", billId).maybeSingle(),
    admin.from("md_bills").select("legiscan_bill_id, change_hash").eq("bill_id", billId).maybeSingle(),
  ]);
  if (!entry) return { changed: false, events: 0 };
  if (bill?.raw_snapshot?.change_hash === entry.change_hash) {
    await admin.from("bills").update({ last_polled_at: new Date().toISOString() }).eq("id", billId);
    return { changed: false, events: 0 };
  }
  const raw = await getLegiscanBill(entry.legiscan_bill_id);
  const row = marylandBillRow(billId, raw);
  const events = opts.tracked ? marylandChanges(billId, bill?.raw_snapshot ?? null, raw) : [];
  await writeBillRows(admin, [row]);
  if (events.length) await insertEventsSafe(admin, events as any);
  return { changed: true, events: events.length, row };
}
