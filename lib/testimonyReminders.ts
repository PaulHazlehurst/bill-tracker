// SERVER-ONLY. Sends testimony / witness sign-up reminders (migration 0012).
// Run by the hourly weekday check; each reminder goes out once (bell, phone
// push, and email to people who get email alerts), the business day before
// and the morning it's due.
//
// Who hears: the teammate who handles the bill (migration 0013), if one is
// set; otherwise everyone on the team who tracks it, or the whole team if
// nobody does. Plus whoever added the deadline. Not on a team: that person.

import { Resend } from "resend";
import { notify } from "@/lib/notifications";
import { remindersFor, reminderText, easternDay, type TestimonyDeadline } from "@/lib/testimony";

type Admin = any;

export async function sendTestimonyReminders(admin: Admin, now = new Date()): Promise<{ due: number; notified: number; emailed: number } | { skipped: string }> {
  const today = easternDay(now);
  const { data, error } = await admin
    .from("testimony_deadlines")
    .select("id, organization_id, user_id, bill_id, kind, hearing_date, due_date, due_time, note, created_by, done_at")
    .is("done_at", null)
    .gte("due_date", today)
    .lte("due_date", new Date(now.getTime() + 5 * 86_400_000).toISOString().slice(0, 10))
    .limit(500);
  if (error) return { skipped: "testimony deadlines aren't set up (database update 0012)" };
  const reminders = remindersFor((data as TestimonyDeadline[]) ?? [], today);
  if (!reminders.length) return { due: 0, notified: 0, emailed: 0 };

  const billIds = Array.from(new Set(reminders.map((r) => r.deadline.bill_id)));
  const orgIds = Array.from(new Set(reminders.map((r) => r.deadline.organization_id).filter(Boolean))) as string[];
  const [{ data: bills }, { data: members }, { data: trackers }, owners] = await Promise.all([
    admin.from("bills").select("id, title").in("id", billIds),
    orgIds.length ? admin.from("profiles").select("id, organization_id, email, email_notifications_enabled").in("organization_id", orgIds) : Promise.resolve({ data: [] }),
    admin.from("tracked_bills").select("bill_id, user_id").in("bill_id", billIds),
    admin.from("bill_owners").select("organization_id, bill_id, owner_id").in("bill_id", billIds).then((r: any) => (r.error ? [] : (r.data as any[]) ?? [])),
  ]);
  const titles = new Map(((bills as any[]) ?? []).map((b) => [b.id, b.title as string]));

  const items: { userId: string; title: string; body: string; url: string; dedupeKey: string }[] = [];
  for (const r of reminders) {
    const d = r.deadline;
    let people: string[];
    const owner = d.organization_id ? (owners as any[]).find((o) => o.organization_id === d.organization_id && o.bill_id === d.bill_id) : null;
    if (owner) {
      people = [owner.owner_id];
    } else if (d.organization_id) {
      const team = ((members as any[]) ?? []).filter((m) => m.organization_id === d.organization_id).map((m) => m.id);
      const tracking = ((trackers as any[]) ?? []).filter((t) => t.bill_id === d.bill_id && team.includes(t.user_id)).map((t) => t.user_id);
      people = tracking.length ? tracking : team;
    } else {
      people = [d.user_id!];
    }
    if (d.created_by) people.push(d.created_by);
    const text = reminderText(r, titles.get(d.bill_id) ?? null);
    for (const userId of Array.from(new Set(people.filter(Boolean)))) {
      items.push({ userId, ...text, url: `/bill/${d.bill_id}`, dedupeKey: r.dedupe });
    }
  }

  // Which of these are new (not already sent), so email goes out only once too.
  const { data: existing } = await admin
    .from("notifications")
    .select("user_id, dedupe_key")
    .in("user_id", Array.from(new Set(items.map((i) => i.userId))))
    .in("dedupe_key", Array.from(new Set(items.map((i) => i.dedupeKey))));
  const sent = new Set(((existing as any[]) ?? []).map((e) => `${e.user_id}|${e.dedupe_key}`));
  const fresh = items.filter((i) => !sent.has(`${i.userId}|${i.dedupeKey}`));
  if (!fresh.length) return { due: reminders.length, notified: 0, emailed: 0 };

  const r = await notify(admin, fresh.map((i) => ({ ...i, kind: "task" as const })));

  let emailed = 0;
  if (process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) {
    const userIds = Array.from(new Set(fresh.map((i) => i.userId)));
    const { data: profiles } = await admin.from("profiles").select("id, email, email_notifications_enabled").in("id", userIds);
    const resend = new Resend(process.env.RESEND_API_KEY);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
    for (const p of (profiles as any[]) ?? []) {
      if (!p.email || !p.email_notifications_enabled) continue;
      const mine = fresh.filter((i) => i.userId === p.id);
      try {
        const { error: sendError } = await resend.emails.send({
          from: process.env.RESEND_FROM_EMAIL,
          to: p.email,
          subject: mine.length === 1 ? mine[0].title : `${mine.length} testimony deadlines coming up`,
          text: mine.map((i) => `${i.title}\n${i.body}\n${appUrl}${i.url}`).join("\n\n"),
        });
        if (!sendError) emailed++;
      } catch (err) {
        console.error("testimony reminder email failed", err);
      }
    }
  }
  return { due: reminders.length, notified: r.created, emailed };
}
