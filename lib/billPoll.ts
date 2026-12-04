// SERVER-ONLY. Re-checks federal bills against congress.gov.
//
// Used by the overnight run (every tracked bill, plus a few untracked ones
// due for their weekly refresh) and by the hourly weekday check (tracked
// bills only, so a floor vote at 11 a.m. is noticed by noon instead of the
// next morning). Maryland bills are skipped here; see lib/marylandSync.ts.

import { mapLimit, chunk, type deadline } from "@/lib/batch";
import { computeRefresh, insertEventsSafe, writeBillRows, nextPollAt, REFRESH_COLUMNS, type StoredBill, type NewEvent } from "@/lib/billRefresh";
import { isMarylandBillId } from "@/lib/maryland";

type Admin = any;

const CONCURRENCY = 8;
const WRITE_CHUNK = 40;

export type PollOptions = {
  /** Tracked bills checked within this many hours are skipped. */
  recheckHours: number;
  /** Untracked bills (suggestions, bills someone only opened) to refresh this run. */
  maxUntracked: number;
  /** Stop starting new work when less than this much time is left. */
  reserveMs?: number;
};

export async function pollFederalBills(admin: Admin, clock: ReturnType<typeof deadline>, opts: PollOptions) {
  // 1. Which federal bills does anyone actually track?
  const { data: trackedRows, error: trackedError } = await admin.from("tracked_bills").select("bill_id");
  if (trackedError) throw new Error(`couldn't load tracked bills: ${trackedError.message}`);
  const trackedIds = Array.from(new Set(((trackedRows as any[]) ?? []).map((r) => r.bill_id as string))).filter((id) => !isMarylandBillId(id));
  const trackedSet = new Set(trackedIds);

  // 2. Tracked bills not checked recently, least-recently-checked first.
  const cutoff = new Date(Date.now() - opts.recheckHours * 3_600_000).toISOString();
  const trackedDue: (StoredBill & { last_polled_at: string | null })[] = [];
  for (const ids of chunk(trackedIds, 100)) {
    const { data, error } = await admin
      .from("bills")
      .select(`${REFRESH_COLUMNS}, last_polled_at`)
      .in("id", ids)
      .or(`last_polled_at.is.null,last_polled_at.lt."${cutoff}"`);
    if (error) console.error("poll: tracked bill load failed", error);
    trackedDue.push(...((data as any[]) ?? []));
  }
  trackedDue.sort((a, b) => String(a.last_polled_at ?? "").localeCompare(String(b.last_polled_at ?? "")));

  // 3. A few untracked bills whose weekly refresh is due.
  let untrackedDue: StoredBill[] = [];
  if (opts.maxUntracked > 0) {
    const { data: untrackedData } = await admin
      .from("bills")
      .select(REFRESH_COLUMNS)
      .lte("next_poll_at", new Date().toISOString())
      .not("id", "like", "md%")
      .order("next_poll_at", { ascending: true })
      .limit(opts.maxUntracked * 3);
    untrackedDue = ((untrackedData as StoredBill[]) ?? []).filter((b) => !trackedSet.has(b.id) && !isMarylandBillId(b.id)).slice(0, opts.maxUntracked);
  }

  const queue: StoredBill[] = [...trackedDue, ...untrackedDue];
  let polled = 0;
  let changed = 0;
  let failed = 0;
  let eventsWritten = 0;
  let timedOut = false;
  const errors: string[] = [];
  const reserve = opts.reserveMs ?? 0;

  for (const group of chunk(queue, WRITE_CHUNK)) {
    if (clock.expired() || clock.remainingMs() < reserve) {
      timedOut = true;
      break;
    }
    const outcomes = await mapLimit(group, CONCURRENCY, (bill) => computeRefresh(bill));

    const rows: Record<string, unknown>[] = [];
    const events: NewEvent[] = [];
    for (const o of outcomes) {
      if (!o.ok || !o.row) {
        failed++;
        if (errors.length < 5 && o.error) errors.push(`${o.id}: ${o.error}`);
        continue;
      }
      polled++;
      if (o.changed) changed++;
      const tracked = trackedSet.has(o.id);
      rows.push({ ...o.row, next_poll_at: nextPollAt(String(o.row.status_stage), tracked), poll_priority: tracked ? "normal" : "dormant" });
      // Events for bills nobody tracks aren't news to anyone - skip them.
      if (tracked) events.push(...o.events);
    }

    await writeBillRows(admin, rows);
    const { error: eventError } = await insertEventsSafe(admin, events);
    if (eventError) console.error("poll: event insert failed", eventError);
    else eventsWritten += events.length;
  }

  return {
    tracked: trackedIds.length,
    trackedDue: trackedDue.length,
    untrackedDue: untrackedDue.length,
    polled,
    changed,
    eventsWritten,
    failed,
    // Anything that didn't fit stays due and is picked up first next run.
    deferred: queue.length - polled - failed,
    timedOut,
    errors,
  };
}
