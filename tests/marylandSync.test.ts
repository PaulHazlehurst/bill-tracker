import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// LegiScan calls go straight to (stubbed) fetch; no usage logging in tests.
vi.mock("@/lib/apiUsageTracker", () => ({ trackedFetch: (url: string, opts: RequestInit) => fetch(url, opts) }));

import { syncMaryland } from "@/lib/marylandSync";
import { deadline } from "@/lib/batch";

// A tiny in-memory stand-in for the Supabase admin client: just the calls
// the Maryland sync makes.
function fakeDb(tables: Record<string, any[]>) {
  const writes: { table: string; op: string; rows: any }[] = [];
  function from(table: string) {
    tables[table] ??= [];
    let rows = () => tables[table];
    const filters: ((r: any) => boolean)[] = [];
    let range: [number, number] | null = null;
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), q),
      in: (c: string, vs: any[]) => (filters.push((r) => vs.includes(r[c])), q),
      like: (c: string, p: string) => (filters.push((r) => String(r[c]).startsWith(p.replace(/%$/, ""))), q),
      range: (a: number, b: number) => ((range = [a, b]), q),
      result: () => {
        let out = rows().filter((r) => filters.every((f) => f(r)));
        if (range) out = out.slice(range[0], range[1] + 1);
        return { data: out, error: null };
      },
      then: (res: any, rej: any) => Promise.resolve(q.result()).then(res, rej),
      maybeSingle: () => Promise.resolve({ data: q.result().data[0] ?? null, error: null }),
      upsert: (input: any[], opts: { onConflict: string }) => {
        writes.push({ table, op: "upsert", rows: input });
        const key = opts?.onConflict ?? "id";
        for (const r of input) {
          const i = tables[table].findIndex((x) => x[key] === r[key]);
          if (i >= 0) tables[table][i] = { ...tables[table][i], ...r };
          else tables[table].push(r);
        }
        return Promise.resolve({ error: null });
      },
      insert: (input: any[]) => {
        writes.push({ table, op: "insert", rows: input });
        tables[table].push(...input);
        return Promise.resolve({ error: null });
      },
    };
    return q;
  }
  return { admin: { from }, writes, tables };
}

const masterList = (hash: string) => ({
  status: "OK",
  masterlist: {
    session: { session_id: 2200, session_name: "2027 Regular Session", year_start: 2027, year_end: 2027, special: 0 },
    "0": { bill_id: 501, number: "HB123", change_hash: hash, title: "Rural Health - Telehealth", description: "", status: 1, last_action: "", last_action_date: "2027-01-20" },
    "1": { bill_id: 502, number: "SB9", change_hash: "s1", title: "Hospitals", description: "", status: 1 },
  },
});

const billV1 = { bill_id: 501, change_hash: "h1", bill_number: "HB123", title: "Rural Health - Telehealth", status: 1, progress: [{ event: 9 }], history: [{ date: "2027-01-20", action: "First Reading", chamber: "H", importance: 1 }], calendar: [], texts: [], supplements: [] };
const billV2 = { ...billV1, change_hash: "h2", calendar: [{ type: "Hearing", date: "2099-02-12", time: "1:00 PM", location: "Room 241", description: "HGO" }] };

describe("Maryland hourly sync", () => {
  const calls: string[] = [];
  let current = { list: masterList("h1"), bill: billV1 as any };
  beforeEach(() => {
    process.env.LEGISCAN_API_KEY = "test-key";
    calls.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      const op = new URL(url).searchParams.get("op")!;
      calls.push(op);
      return new Response(JSON.stringify(op === "getMasterList" ? current.list : { status: "OK", bill: current.bill }), { status: 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LEGISCAN_API_KEY;
  });

  it("is off without a key", async () => {
    delete process.env.LEGISCAN_API_KEY;
    const { admin } = fakeDb({});
    expect(await syncMaryland(admin, deadline(30_000))).toEqual({ skipped: "LEGISCAN_API_KEY isn't set" });
  });

  it("loads the session list, then only re-reads tracked bills that changed", async () => {
    const db = fakeDb({ tracked_bills: [{ bill_id: "mdhb-123-2027" }, { bill_id: "hr-1-119" }], bills: [{ id: "mdhb-123-2027", raw_snapshot: billV1 }] });

    // First run: the whole list is new; the tracked bill hasn't changed.
    current = { list: masterList("h1"), bill: billV1 };
    const first = await syncMaryland(db.admin, deadline(30_000));
    expect(first).toMatchObject({ sessionYear: 2027, billsInSession: 2, indexUpdated: 2, tracked: 1, refreshed: 0 });
    expect(calls).toEqual(["getMasterList"]);
    expect(db.tables.md_bills.map((r) => r.bill_id).sort()).toEqual(["mdhb-123-2027", "mdsb-9-2027"]);

    // Nothing changed: one lookup, nothing written.
    calls.length = 0;
    const second = await syncMaryland(db.admin, deadline(30_000));
    expect(second).toMatchObject({ indexUpdated: 0, refreshed: 0, eventsWritten: 0 });
    expect(calls).toEqual(["getMasterList"]);

    // A hearing is scheduled: the fingerprint moves, the bill is re-read and an event is written.
    current = { list: masterList("h2"), bill: billV2 };
    calls.length = 0;
    const third = await syncMaryland(db.admin, deadline(30_000));
    expect(third).toMatchObject({ indexUpdated: 1, refreshed: 1, eventsWritten: 1, failed: 0 });
    expect(calls).toEqual(["getMasterList", "getBill"]);
    const event = db.tables.bill_events[0];
    expect(event).toMatchObject({ bill_id: "mdhb-123-2027", event_type: "hearing_scheduled" });
    expect(db.tables.bills.find((b) => b.id === "mdhb-123-2027").raw_snapshot.change_hash).toBe("h2");
  });

  it("reports LegiScan refusing the key", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ status: "ERROR", alert: { message: "Invalid API key" } }), { status: 200 }));
    const { admin } = fakeDb({});
    await expect(syncMaryland(admin, deadline(30_000))).rejects.toThrow("Invalid API key");
  });
});
