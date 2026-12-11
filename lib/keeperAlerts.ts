// SERVER-ONLY (except the pure helpers). Tells whoever keeps the site
// running, right away, when a scheduled check fails or skips part of its work.
//
// Before, the two daily jobs only checked on each other, so a problem was
// heard about hours later, and a step skipped for lack of time (say the
// Monday client reports) was never reported at all. Now every run looks at
// its own result as it finishes. If anything failed or was skipped, the
// keeper gets:
//   - an email (if email is set up),
//   - a bell notification in the app, and a phone push if they've turned on
//     push alerts,
// at most once every 6 hours for the same problem, so a stuck check doesn't
// buzz a phone every hour.
//
// The keeper is whoever ALERT_EMAIL names (comma-separated), otherwise every
// team owner (lib/jobLog.ts alertRecipients). The morning jobs also check
// that the hourly check is still running on weekdays.

import { Resend } from "resend";
import { alertRecipients, JOB_LABELS, type JobName } from "@/lib/jobLog";
import { notify } from "@/lib/notifications";

type Admin = any;

const REPEAT_AFTER_MS = 6 * 3_600_000;

export type StepNote = { step: string; problem: "failed" | "skipped"; detail?: string };

/** Plain sentences for what went wrong in one run. Pure. */
export function describeProblems(job: JobName, notes: StepNote[], extra: { trackedDeferred?: number; billsFailed?: number; sendFailures?: number } = {}): string[] {
  const out: string[] = [];
  for (const n of notes) {
    if (n.problem === "failed") out.push(`${n.step} failed${n.detail ? `: ${n.detail}` : "."}`);
    else out.push(`${n.step} was skipped${n.detail ? ` (${n.detail})` : " because the run ran out of time"}.`);
  }
  if (extra.trackedDeferred && extra.trackedDeferred > 0) {
    out.push(`${extra.trackedDeferred} tracked bill${extra.trackedDeferred === 1 ? " wasn't" : "s weren't"} checked before time ran out. ${extra.trackedDeferred === 1 ? "It goes" : "They go"} first next run.`);
  }
  if (extra.billsFailed && extra.billsFailed >= 3) {
    out.push(`congress.gov wouldn't return ${extra.billsFailed} bills. It may be having problems.`);
  }
  if (extra.sendFailures && extra.sendFailures > 0) {
    out.push(`${extra.sendFailures} alert${extra.sendFailures === 1 ? "" : "s"} (email, text or push) couldn't be sent.`);
  }
  return out;
}

/** A short fingerprint, so the same problem isn't reported again within 6 hours but a new one is. Pure. */
export function problemKey(job: JobName, problems: string[]): string {
  const text = problems.map((p) => p.replace(/\d+/g, "#")).sort().join("|");
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return `keeper:${job}:${(h >>> 0).toString(36)}`;
}

/**
 * How long the hourly check may go quiet before it counts as stopped. It runs
 * weekdays about 7am–9pm Eastern, so Tuesday–Saturday mornings it should have
 * run the evening before; Sunday and Monday mornings, on Friday. Pure.
 */
export function hourlyMaxAgeHours(now: Date): number {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(now);
  return weekday === "Sun" || weekday === "Mon" ? 60 : 12;
}

async function keeperUserIds(admin: Admin, emails: string[]): Promise<string[]> {
  if (!emails.length) return [];
  try {
    const { data } = await admin.from("profiles").select("id, email").in("email", emails);
    return ((data as any[]) ?? []).map((p) => p.id);
  } catch {
    return [];
  }
}

/** Reports a run's problems to the keeper. Never throws. */
export async function alertKeeper(admin: Admin, job: JobName, problems: string[]): Promise<{ alerted: boolean; reason?: string }> {
  if (!problems.length) return { alerted: false };
  try {
    const key = problemKey(job, problems);
    const { data: state } = await admin.from("sync_state").select("last_run_at").eq("key", key).maybeSingle();
    if (state?.last_run_at && Date.now() - new Date(state.last_run_at).getTime() < REPEAT_AFTER_MS) return { alerted: false, reason: "already reported" };

    const emails = await alertRecipients(admin);
    const label = JOB_LABELS[job];
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
    let delivered = false;

    // Bell + phone push for the keeper's own account(s).
    const userIds = await keeperUserIds(admin, emails);
    if (userIds.length) {
      const r = await notify(admin, userIds.map((userId) => ({
        userId,
        kind: "site" as const,
        title: `${label}: needs a look`,
        body: problems.join(" "),
        url: "/api-usage",
        dedupeKey: `${key}:${new Date().toISOString().slice(0, 13)}`,
      })));
      delivered = r.created > 0;
    }

    if (emails.length && process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const list = problems.map((p) => `- ${p}`).join("\n");
      const { error } = await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL,
        to: emails,
        subject: `Bill Tracker: ${label.toLowerCase()} needs a look`,
        text: `${label} just finished with problems:\n\n${list}\n\nThe Data sources page shows recent runs and tests every connection:\n${appUrl}/api-usage\n\nTo run it again by hand, open ${appUrl}/api/cron/${job}?secret=YOUR_CRON_SECRET`,
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;color:#0e1530"><p style="font-size:16px;font-weight:600">${escapeHtml(label)} just finished with problems:</p><ul style="font-size:14px;line-height:1.5">${problems.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul><p style="font-size:14px">The <a href="${appUrl}/api-usage">Data sources page</a> shows recent runs and tests every connection.</p><p style="font-size:13px;color:#5b6478">To run it again by hand, open ${escapeHtml(appUrl)}/api/cron/${job}?secret=YOUR_CRON_SECRET</p></div>`,
      });
      if (!error) delivered = true;
    }

    if (delivered) await admin.from("sync_state").upsert({ key, last_run_at: new Date().toISOString() });
    return delivered ? { alerted: true } : { alerted: false, reason: "no keeper account or email set up" };
  } catch (err) {
    console.error("keeper alert failed", err);
    return { alerted: false, reason: "error" };
  }
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
