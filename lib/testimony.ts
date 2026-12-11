// Testimony and witness sign-up deadlines (migration 0012): what's due,
// who to remind and when. The pure parts are tested in tests/testimony.test.ts.

import { citationFor } from "@/lib/billMeta";

export type TestimonyKind = "written" | "sign_up" | "other";

export const TESTIMONY_KIND_LABELS: Record<TestimonyKind, string> = {
  written: "Written testimony due",
  sign_up: "Witness sign-up closes",
  other: "Deadline",
};

export type TestimonyDeadline = {
  id: string;
  organization_id: string | null;
  user_id: string | null;
  bill_id: string;
  kind: TestimonyKind;
  hearing_date: string | null;
  due_date: string;
  due_time: string | null;
  note: string | null;
  created_by: string | null;
  done_at: string | null;
};

/** YYYY-MM-DD in Eastern time. */
export function easternDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The next weekday after `day` (Friday -> Monday). */
export function nextBusinessDay(day: string): string {
  let next = addDays(day, 1);
  while ([0, 6].includes(new Date(`${next}T12:00:00Z`).getUTCDay())) next = addDays(next, 1);
  return next;
}

export type Reminder = { deadline: TestimonyDeadline; when: "today" | "soon"; dedupe: string };

/**
 * Which open deadlines to remind about today: anything due today, and
 * anything due by the next business day (so a Monday deadline is flagged on
 * Friday). Each deadline gets at most one "soon" and one "today" reminder.
 */
export function remindersFor(deadlines: TestimonyDeadline[], today: string): Reminder[] {
  const horizon = nextBusinessDay(today);
  const out: Reminder[] = [];
  for (const d of deadlines) {
    if (d.done_at) continue;
    if (d.due_date === today) out.push({ deadline: d, when: "today", dedupe: `testimony:${d.id}:today` });
    else if (d.due_date > today && d.due_date <= horizon) out.push({ deadline: d, when: "soon", dedupe: `testimony:${d.id}:soon` });
  }
  return out;
}

function weekdayName(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

/** The reminder's wording. */
export function reminderText(r: Reminder, billTitle: string | null): { title: string; body: string } {
  const d = r.deadline;
  const label = TESTIMONY_KIND_LABELS[d.kind] ?? "Deadline";
  const when = r.when === "today" ? "today" : weekdayName(d.due_date);
  const cite = citationFor(d.bill_id);
  return {
    title: `${cite}: ${label.toLowerCase()} ${when}${d.due_time ? ` at ${d.due_time}` : ""}`,
    body: [billTitle, d.hearing_date ? `Hearing ${d.hearing_date}.` : null, d.note].filter(Boolean).join(" "),
  };
}
