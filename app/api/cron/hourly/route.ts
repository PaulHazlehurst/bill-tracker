import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { deadline } from "@/lib/batch";
import { startJobRun, finishJobRun, lastCleanStart, changeWindowStart } from "@/lib/jobLog";
import { alertKeeper, describeProblems, type StepNote } from "@/lib/keeperAlerts";
import { syncMaryland } from "@/lib/marylandSync";
import { pollFederalBills } from "@/lib/billPoll";
import { deliverInstantAlerts } from "@/lib/billAlerts";
import { sendTestimonyReminders } from "@/lib/testimonyReminders";

// The hourly weekday check. Vercel's free plan allows only two daily
// scheduled jobs, so this one is started by Supabase's own scheduler
// (pg_cron) instead - see supabase/setup/hourly-checks.sql. It works the
// same on any host.
//
// Each run: Maryland bills (one LegiScan lookup plus one per changed tracked
// bill), then tracked federal bills not checked in the last 45 minutes, then
// the bell, push alerts and texts for anything that changed. The email
// summary still goes out once, in the morning.
//
// Federal bills: one congress.gov call asks which bills changed since the last
// clean run, and only tracked bills on that list are looked up, so a run costs
// a couple of calls instead of one per tracked bill.
export const maxDuration = 60;

const BUDGET_MS = 50_000;
// Leave this much for sending alerts after the checks.
const ALERT_RESERVE_MS = 8_000;

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const querySecret = req.nextUrl.searchParams.get("secret");
  const authorized = !!process.env.CRON_SECRET && (auth === `Bearer ${process.env.CRON_SECRET}` || querySecret === process.env.CRON_SECRET);
  if (!authorized) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const clock = deadline(BUDGET_MS);
  const admin = createAdminClient();
  const runId = await startJobRun(admin, "hourly");

  try {
    // Each step is wrapped so one source being down never blocks the others.
    let maryland: Awaited<ReturnType<typeof syncMaryland>> | { error: string } | null = null;
    try {
      maryland = await syncMaryland(admin, { ...clock, remainingMs: () => clock.remainingMs() - 25_000 });
    } catch (err: any) {
      console.error("hourly: maryland sync failed", err);
      maryland = { error: String(err?.message ?? err) };
    }

    let federal: Awaited<ReturnType<typeof pollFederalBills>> | { error: string } | null = null;
    try {
      // Ask congress.gov what changed since the last clean run, then look up
      // only those tracked bills (the overnight check still looks at all of them).
      const changedSince = changeWindowStart(await lastCleanStart(admin, "hourly")) ?? undefined;
      federal = await pollFederalBills(admin, clock, { recheckHours: 0.75, maxUntracked: 0, reserveMs: ALERT_RESERVE_MS, changedSince });
    } catch (err: any) {
      console.error("hourly: federal check failed", err);
      federal = { error: String(err?.message ?? err) };
    }

    let alerts: Awaited<ReturnType<typeof deliverInstantAlerts>> | { error: string } | null = null;
    try {
      alerts = await deliverInstantAlerts(admin);
    } catch (err: any) {
      console.error("hourly: alerts failed", err);
      alerts = { error: String(err?.message ?? err) };
    }

    // Testimony and witness sign-up reminders (the business day before, and the morning of).
    let testimony: Awaited<ReturnType<typeof sendTestimonyReminders>> | { error: string } | null = null;
    try {
      testimony = await sendTestimonyReminders(admin);
    } catch (err: any) {
      console.error("hourly: testimony reminders failed", err);
      testimony = { error: String(err?.message ?? err) };
    }

    const failures = [maryland, federal, alerts].filter((s) => s && "error" in s).map((s: any) => s.error);
    const notes: StepNote[] = [];
    if (maryland && "error" in maryland) notes.push({ step: "Checking Maryland bills (LegiScan)", problem: "failed", detail: maryland.error });
    if (federal && "error" in federal) notes.push({ step: "Checking federal bills (congress.gov)", problem: "failed", detail: federal.error });
    if (alerts && "error" in alerts) notes.push({ step: "Sending quick alerts", problem: "failed", detail: alerts.error });
    if (testimony && "error" in testimony) notes.push({ step: "Testimony deadline reminders", problem: "failed", detail: testimony.error });
    const problems = describeProblems("hourly", notes, {
      trackedDeferred: federal && !("error" in federal) ? federal.trackedDeferred : 0,
      billsFailed: federal && !("error" in federal) ? federal.failed : 0,
      sendFailures: alerts && !("error" in alerts) ? alerts.sendFailures : 0,
    });
    const summary = { maryland, federal, alerts, testimony, problems, ms: clock.elapsedMs() };
    await finishJobRun(admin, runId, { ok: failures.length === 0, summary, error: failures.length ? failures.join("; ") : null });
    const keeper = await alertKeeper(admin, "hourly", problems);
    return NextResponse.json({ ...summary, keeper });
  } catch (err: any) {
    const message = String(err?.message ?? err);
    console.error("hourly: run failed", err);
    await finishJobRun(admin, runId, { ok: false, error: message });
    await alertKeeper(admin, "hourly", describeProblems("hourly", [{ step: "The whole run", problem: "failed", detail: message }]));
    return NextResponse.json({ error: "hourly check failed", detail: message }, { status: 500 });
  }
}
