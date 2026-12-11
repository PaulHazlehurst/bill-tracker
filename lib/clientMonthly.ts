// The monthly "What we did for you" report: the work your team logged for a
// client (client_activities, migration 0013) plus what their bills did that
// month. Pure: the API route gathers rows, this shapes them and writes the
// email. Tested in tests/clientMonthly.test.ts.

import { citationFor } from "@/lib/billMeta";
import { STAGE_LABELS } from "@/lib/billStage";
import { POSITION_LABELS, type ReportBill, type ReportEvent } from "@/lib/clientReport";

export type ActivityKind = "meeting" | "call" | "email" | "testimony" | "comment" | "event" | "other";

export const ACTIVITY_LABELS: Record<ActivityKind, { one: string; many: string }> = {
  meeting: { one: "Meeting", many: "Meetings" },
  call: { one: "Call", many: "Calls" },
  email: { one: "Email or letter", many: "Emails and letters" },
  testimony: { one: "Testimony", many: "Testimony" },
  comment: { one: "Comment filed", many: "Comments filed" },
  event: { one: "Event", many: "Events" },
  other: { one: "Other work", many: "Other work" },
};

export const ACTIVITY_KINDS = Object.keys(ACTIVITY_LABELS) as ActivityKind[];

export type Activity = { id: string; occurred_on: string; kind: ActivityKind; summary: string; bill_id: string | null };

export type MonthlyReport = {
  clientName: string;
  firmName: string;
  month: string; // YYYY-MM
  monthLabel: string; // "January 2027"
  totals: { kind: ActivityKind; label: string; count: number }[];
  activities: { date: string; kind: ActivityKind; label: string; summary: string; citation: string | null; billId: string | null }[];
  moved: { billId: string; citation: string; title: string; stageLabel: string; lines: { date: string; text: string }[] }[];
  portfolio: { billId: string; citation: string; title: string; stageLabel: string; positionLabel: string }[];
};

const MOVE_TYPES = new Set(["status_change", "new_action", "text_published", "cbo_published", "hearing_scheduled", "fiscal_note"]);

/** "2027-01" -> first and last day, or null if it isn't a month. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function buildMonthlyReport(input: { clientName: string; firmName: string; month: string; activities: Activity[]; bills: ReportBill[]; events: ReportEvent[] }): MonthlyReport {
  const range = monthRange(input.month);
  const inMonth = (d: string) => !!range && d.slice(0, 10) >= range.from && d.slice(0, 10) <= range.to;
  const byId = new Map(input.bills.map((b) => [b.billId, b]));

  const activities = input.activities
    .filter((a) => inMonth(a.occurred_on))
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on))
    .map((a) => ({
      date: a.occurred_on,
      kind: a.kind,
      label: ACTIVITY_LABELS[a.kind]?.one ?? "Work",
      summary: a.summary,
      billId: a.bill_id,
      citation: a.bill_id ? citationFor(a.bill_id) : null,
    }));

  const totals = ACTIVITY_KINDS.map((kind) => {
    const count = activities.filter((a) => a.kind === kind).length;
    return { kind, label: count === 1 ? ACTIVITY_LABELS[kind].one : ACTIVITY_LABELS[kind].many, count };
  }).filter((t) => t.count > 0);

  const grouped = new Map<string, ReportEvent[]>();
  for (const e of input.events) {
    if (!byId.has(e.billId) || !MOVE_TYPES.has(e.type) || !inMonth(e.date)) continue;
    grouped.set(e.billId, [...(grouped.get(e.billId) ?? []), e]);
  }
  const moved = Array.from(grouped.entries())
    .map(([billId, evs]) => {
      const b = byId.get(billId)!;
      const seen = new Set<string>();
      const lines = [...evs]
        .sort((x, y) => (x.type === "status_change" ? 0 : 1) - (y.type === "status_change" ? 0 : 1) || y.date.localeCompare(x.date))
        .filter((e) => (seen.has(e.summary) ? false : (seen.add(e.summary), true)))
        .slice(0, 4)
        .map((e) => ({ date: e.date.slice(0, 10), text: e.summary }));
      return { billId, citation: citationFor(billId), title: b.title, stageLabel: STAGE_LABELS[b.stage] ?? b.stage, lines };
    })
    .sort((a, b) => a.citation.localeCompare(b.citation));

  const portfolio = input.bills.map((b) => ({
    billId: b.billId,
    citation: citationFor(b.billId),
    title: b.title,
    stageLabel: STAGE_LABELS[b.stage] ?? b.stage,
    positionLabel: POSITION_LABELS[b.position] ?? b.position,
  }));

  return { clientName: input.clientName, firmName: input.firmName, month: input.month, monthLabel: monthLabel(input.month), totals, activities, moved, portfolio };
}

/** One plain sentence for the top of the report. */
export function monthlyHeadline(r: MonthlyReport): string {
  const work = r.totals.map((t) => `${t.count} ${t.label.toLowerCase()}`);
  const list = work.length <= 1 ? work.join("") : `${work.slice(0, -1).join(", ")} and ${work[work.length - 1]}`;
  const parts: string[] = [];
  if (list) parts.push(`In ${r.monthLabel}, ${r.firmName} logged ${list} on your behalf`);
  if (r.moved.length) parts.push(`${r.moved.length} of your bills moved`);
  if (!parts.length) return `Nothing was logged for ${r.monthLabel} yet.`;
  return `${parts.join(", and ")}.`;
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function prettyDay(d: string) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function monthlyEmail(r: MonthlyReport, opts: { replyName?: string | null } = {}): { subject: string; html: string; text: string } {
  const subject = `What we did for you in ${r.monthLabel}: ${r.firmName} for ${r.clientName}`;
  const headline = monthlyHeadline(r);
  const text = [
    `${r.firmName} · ${r.clientName}`,
    `WHAT WE DID FOR YOU: ${r.monthLabel.toUpperCase()}`,
    "",
    headline,
    "",
    "OUR WORK",
    ...(r.activities.length ? r.activities.map((a) => `${prettyDay(a.date)}  ${a.label}${a.citation ? ` (${a.citation})` : ""}: ${a.summary}`) : ["Nothing logged this month."]),
    "",
    "WHAT YOUR BILLS DID",
    ...(r.moved.length ? r.moved.flatMap((m) => [`${m.citation} ${m.title} (${m.stageLabel})`, ...m.lines.map((l) => `  - ${prettyDay(l.date)}: ${l.text}`)]) : ["None of your bills moved this month."]),
    "",
    "WHERE WE STAND",
    ...r.portfolio.map((p) => `${p.citation}: ${p.positionLabel}. ${p.title} (${p.stageLabel})`),
    "",
    opts.replyName ? `Questions? Reply to this email to reach ${opts.replyName}.` : "",
  ].join("\n");

  const section = (title: string, body: string) => `<h2 style="font-size:15px;margin:24px 0 8px;color:#0e1530">${esc(title)}</h2>${body}`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:620px;color:#0e1530;line-height:1.5">
<p style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#5b6478;margin:0">${esc(r.firmName)} · ${esc(r.clientName)}</p>
<h1 style="font-size:22px;margin:4px 0 12px">What we did for you in ${esc(r.monthLabel)}</h1>
<p style="font-size:15px">${esc(headline)}</p>
${section("Our work", r.activities.length ? `<ul style="padding-left:18px;font-size:14px">${r.activities.map((a) => `<li><strong>${esc(prettyDay(a.date))}, ${esc(a.label)}${a.citation ? ` (${esc(a.citation)})` : ""}:</strong> ${esc(a.summary)}</li>`).join("")}</ul>` : `<p style="font-size:14px;color:#5b6478">Nothing logged this month.</p>`)}
${section("What your bills did", r.moved.length ? r.moved.map((m) => `<p style="font-size:14px;margin:10px 0 2px"><strong>${esc(m.citation)}</strong> ${esc(m.title)} <span style="color:#5b6478">(${esc(m.stageLabel)})</span></p><ul style="padding-left:18px;font-size:13px;margin:0">${m.lines.map((l) => `<li>${esc(prettyDay(l.date))}: ${esc(l.text)}</li>`).join("")}</ul>`).join("") : `<p style="font-size:14px;color:#5b6478">None of your bills moved this month.</p>`)}
${section("Where we stand", `<ul style="padding-left:18px;font-size:14px">${r.portfolio.map((p) => `<li><strong>${esc(p.citation)}: ${esc(p.positionLabel)}.</strong> ${esc(p.title)} <span style="color:#5b6478">(${esc(p.stageLabel)})</span></li>`).join("")}</ul>`)}
${opts.replyName ? `<p style="font-size:13px;color:#5b6478;margin-top:24px">Questions? Reply to this email to reach ${esc(opts.replyName)}.</p>` : ""}
</div>`;
  return { subject, html, text };
}
