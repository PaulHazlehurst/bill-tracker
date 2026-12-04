// SERVER-ONLY. Quick alerts for bill changes: the bell, phone/computer push
// and text messages.
//
// The hourly check calls deliverInstantAlerts() right after it finds changes,
// so a hearing or a floor vote reaches people within the hour. Each event it
// handles is stamped `instant_sent_at`; the morning run then sends only the
// email summary for those (still once a day) and skips the bell/push/text it
// already sent. Before database update 0009 there's no stamp, so everything
// waits for the morning run exactly as before.

import { citationFor } from "@/lib/billMeta";
import { billNotifications } from "@/lib/billNotifications";
import { notify } from "@/lib/notifications";
import { sendSms, smsConfigured } from "@/lib/sms";

type Admin = any;

export type AlertEvent = { id: string; bill_id: string; summary: string; event_type: string; bills?: any };
export type Tracker = { bill_id: string; user_id: string; notify_email?: boolean; notify_sms?: boolean };

/** One text per person, however many bills moved. Pure. */
export function smsBodies(trackers: Tracker[], eventsByBill: Map<string, AlertEvent[]>): Map<string, string> {
  const lines = new Map<string, string[]>();
  for (const t of trackers) {
    if (!t.notify_sms) continue;
    const evs = eventsByBill.get(t.bill_id);
    if (!evs?.length) continue;
    const lead = evs.find((e) => e.event_type === "status_change") ?? evs.find((e) => e.event_type === "hearing_scheduled") ?? evs[evs.length - 1];
    const list = lines.get(t.user_id) ?? [];
    const line = `${citationFor(t.bill_id)}: ${lead.summary}`;
    if (!list.includes(line)) list.push(line);
    lines.set(t.user_id, list);
  }
  const out = new Map<string, string>();
  for (const [userId, list] of lines) {
    const body = list.length === 1 ? list[0] : `${list.length} bills moved: ${list.slice(0, 3).join(" | ")}${list.length > 3 ? " | ..." : ""}`;
    out.set(userId, `Bill Tracker: ${body}`.slice(0, 290) + " Reply STOP to stop.");
  }
  return out;
}

export function groupByBill<E extends { bill_id: string }>(events: E[]): Map<string, E[]> {
  const out = new Map<string, E[]>();
  for (const e of events) {
    const arr = out.get(e.bill_id) ?? [];
    arr.push(e);
    out.set(e.bill_id, arr);
  }
  return out;
}

/** Sends bell/push notifications and texts for these events. Doesn't stamp anything. */
export async function sendQuickAlerts(admin: Admin, events: AlertEvent[], trackers: Tracker[]): Promise<{ notifications: { created: number; pushed: number } | null; smsSent: number; sendFailures: number }> {
  const eventsByBill = groupByBill(events);
  let notifications: { created: number; pushed: number } | null = null;
  try {
    notifications = await notify(admin, billNotifications(trackers, eventsByBill));
  } catch (err) {
    console.error("alerts: notifications failed", err);
  }

  let smsSent = 0;
  let sendFailures = 0;
  if (smsConfigured()) {
    const bodies = smsBodies(trackers, eventsByBill);
    if (bodies.size) {
      const { data: profiles } = await admin.from("profiles").select("id, phone").in("id", Array.from(bodies.keys()));
      for (const p of (profiles as any[]) ?? []) {
        if (!p.phone) continue;
        try {
          await sendSms(p.phone, bodies.get(p.id)!);
          smsSent++;
        } catch (err) {
          sendFailures++;
          console.error("alerts: sms send failed", err);
        }
      }
    }
  }
  return { notifications, smsSent, sendFailures };
}

/**
 * Bell, push and texts for changes found since the last run. Events older
 * than a day and a half are left for the morning run, so turning this on for
 * the first time can't send a burst of stale alerts.
 */
export async function deliverInstantAlerts(admin: Admin): Promise<{ skipped?: string; events: number; smsSent: number; notifications: { created: number; pushed: number } | null; sendFailures: number }> {
  const since = new Date(Date.now() - 36 * 3_600_000).toISOString();
  const { data, error } = await admin
    .from("bill_events")
    .select("id, bill_id, summary, event_type, occurred_at, bills(title)")
    .is("instant_sent_at", null)
    .is("notified_at", null)
    .gte("occurred_at", since)
    .order("occurred_at", { ascending: true })
    .limit(300);
  if (error) return { skipped: /instant_sent_at/.test(error.message) ? "database update 0009 hasn't been run" : error.message, events: 0, smsSent: 0, notifications: null, sendFailures: 0 };
  const events = (data as AlertEvent[]) ?? [];
  if (!events.length) return { events: 0, smsSent: 0, notifications: null, sendFailures: 0 };

  const billIds = Array.from(new Set(events.map((e) => e.bill_id)));
  const { data: trackers } = await admin.from("tracked_bills").select("bill_id, user_id, notify_email, notify_sms").in("bill_id", billIds);
  // Stamp first: if sending crashes halfway, the morning email still covers
  // everything, and nobody gets the same text twice.
  await admin.from("bill_events").update({ instant_sent_at: new Date().toISOString() }).in("id", events.map((e) => e.id));
  const sent = await sendQuickAlerts(admin, events, (trackers as Tracker[]) ?? []);
  return { events: events.length, ...sent };
}
