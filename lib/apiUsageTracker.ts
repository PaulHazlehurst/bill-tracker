import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

// Wraps fetch() for every outbound call to an external, rate-limited API
// (congress.gov, LDA.gov) so we can show real usage on the API Usage page.
//
// Two signals get captured, since only one service reliably provides both:
// 1. Every call is logged as its own row (api_call_log) - a simple, honest
//    self-count that works regardless of what the API itself reports.
// 2. If the response includes X-RateLimit-Limit/X-RateLimit-Remaining
//    headers (confirmed real for congress.gov, since it runs on api.data.gov's
//    API Umbrella platform - unconfirmed for LDA.gov), that authoritative
//    number is captured too and shown as the primary figure when available.
//
// Saving the count no longer holds up the call it counts. Calls are tallied
// in memory and written in one go after the response is sent (Next's
// `after()`, which the host keeps alive for), one insert per batch instead
// of one database round trip per outside call. Outside a request (tests,
// scripts) it saves straight away. A logging failure is swallowed either way
// so it never breaks the feature being used.

const pending: { service: string }[] = [];
const latestLimits = new Map<string, { limit_value: number; remaining_value: number }>();
let flushScheduled = false;

export async function flushApiUsage(): Promise<void> {
  flushScheduled = false;
  const rows = pending.splice(0, pending.length);
  const limits = Array.from(latestLimits.entries());
  latestLimits.clear();
  if (!rows.length && !limits.length) return;
  try {
    const admin = createAdminClient();
    if (rows.length) await admin.from("api_call_log").insert(rows);
    for (const [service, l] of limits) {
      await admin.from("api_rate_limit_snapshot").upsert({ service, ...l, updated_at: new Date().toISOString() });
    }
    // Opportunistic cleanup so this table never grows unbounded - the usage
    // page only ever needs the last 24 hours, so nothing older than 48 is
    // worth keeping.
    if (Math.random() < 0.04) {
      const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      await admin.from("api_call_log").delete().lt("called_at", cutoff);
    }
  } catch (err) {
    console.error("api usage tracking failed", err);
  }
}

export async function trackedFetch(url: string, options: RequestInit, service: string): Promise<Response> {
  const res = await fetch(url, options);
  pending.push({ service });
  const limit = res.headers.get("x-ratelimit-limit");
  const remaining = res.headers.get("x-ratelimit-remaining");
  if (limit !== null && remaining !== null) latestLimits.set(service, { limit_value: Number(limit), remaining_value: Number(remaining) });

  if (!flushScheduled) {
    flushScheduled = true;
    try {
      after(flushApiUsage);
    } catch {
      // Not inside a request: save now.
      await flushApiUsage();
    }
  }
  return res;
}
