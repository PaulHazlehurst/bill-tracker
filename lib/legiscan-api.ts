// SERVER-ONLY. LegiScan's API, used for Maryland General Assembly bills.
//
// Needs LEGISCAN_API_KEY (free at legiscan.com/legiscan; 30,000 lookups a
// month). Without it, Maryland tracking is simply off.
//
// How few lookups this uses: one getMasterList call returns every bill in
// the session with a "change_hash" fingerprint that changes whenever the
// bill does. We compare fingerprints and only call getBill for tracked bills
// whose fingerprint moved. Checking hourly on weekdays is roughly 350
// master-list calls a month, plus one per real change.
//
// LegiScan data is licensed CC BY 4.0, so pages showing it say so.

import { trackedFetch } from "@/lib/apiUsageTracker";

const BASE = "https://api.legiscan.com/";

export function legiscanConfigured(): boolean {
  return !!process.env.LEGISCAN_API_KEY;
}

async function call(op: string, params: Record<string, string>, timeoutMs = 20_000): Promise<any> {
  const key = process.env.LEGISCAN_API_KEY;
  if (!key) throw new Error("LEGISCAN_API_KEY isn't set");
  const url = `${BASE}?${new URLSearchParams({ key, op, ...params }).toString()}`;
  const res = await trackedFetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }, "legiscan_md");
  if (!res.ok) throw new Error(`LegiScan ${op}: HTTP ${res.status}`);
  const json = await res.json();
  if (json?.status === "ERROR") throw new Error(`LegiScan ${op}: ${json?.alert?.message ?? "request refused"}`);
  return json;
}

/** Every bill in Maryland's current session (one lookup). */
export function getMarylandMasterList(): Promise<any> {
  return call("getMasterList", { state: "MD" }, 30_000);
}

/** One bill's full record: history, sponsors, hearings, documents. */
export async function getLegiscanBill(legiscanBillId: number): Promise<any> {
  const json = await call("getBill", { id: String(legiscanBillId) });
  if (!json?.bill) throw new Error("LegiScan getBill: empty response");
  return json.bill;
}

/** Every legislator in a session (one lookup). */
export function getSessionPeople(sessionId: number): Promise<any> {
  return call("getSessionPeople", { id: String(sessionId) });
}

/** Every bill one legislator has sponsored, across sessions (one lookup). */
export function getSponsoredList(peopleId: number): Promise<any> {
  return call("getSponsoredList", { id: String(peopleId) });
}
