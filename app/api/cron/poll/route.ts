import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { deadline } from "@/lib/batch";
import { pollFederalBills } from "@/lib/billPoll";
import { startJobRun, finishJobRun, checkAndAlert } from "@/lib/jobLog";
import { alertKeeper, describeProblems, hourlyMaxAgeHours, type StepNote } from "@/lib/keeperAlerts";
import { syncWeekAhead } from "@/lib/meetings";
import { syncDrugBoards } from "@/lib/drugBoardsSync";

// 60s is the Hobby-plan ceiling. Without an explicit value Vercel applies a
// short default and kills the job partway through.
export const maxDuration = 60;

// Stop a little before the platform limit so a run always ends on a clean write.
const BUDGET_MS = 48_000;
// Tracked bills are checked every run. Bills nobody tracks (discovery
// suggestions, bills someone only opened) are refreshed weekly at most and
// capped per run, so they can never crowd out the bills people care about -
// previously every suggestion ever made was polled alongside tracked bills
// in the same 200-bill window.
const MAX_UNTRACKED_PER_RUN = 30;
const TRACKED_RECHECK_HOURS = 18;

export async function GET(req: NextRequest) {
  // Vercel Cron sends the Authorization header. ?secret= exists so the job
  // can also be triggered by pasting a URL into a browser for testing.
  const auth = req.headers.get("authorization");
  const querySecret = req.nextUrl.searchParams.get("secret");
  const authorized = !!process.env.CRON_SECRET && (auth === `Bearer ${process.env.CRON_SECRET}` || querySecret === process.env.CRON_SECRET);
  if (!authorized) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const clock = deadline(BUDGET_MS);
  const admin = createAdminClient();
  const runId = await startJobRun(admin, "poll");

  try {
    const summary = await runPoll(admin, clock);
    const problems = describeProblems("poll", summary.notes, { trackedDeferred: summary.trackedDeferred, billsFailed: summary.failed });
    await finishJobRun(admin, runId, { ok: true, summary: { ...summary, problems } });
    const keeper = await alertKeeper(admin, "poll", problems);
    return NextResponse.json({ ...summary, problems, keeper });
  } catch (err: any) {
    const message = String(err?.message ?? err);
    console.error("poll: run failed", err);
    await finishJobRun(admin, runId, { ok: false, error: message });
    await alertKeeper(admin, "poll", describeProblems("poll", [{ step: "The whole run", problem: "failed", detail: message }]));
    return NextResponse.json({ error: "poll failed", detail: message }, { status: 500 });
  }
}

async function runPoll(admin: ReturnType<typeof createAdminClient>, clock: ReturnType<typeof deadline>) {
  // Tracked federal bills not checked in the last ~day, plus a few untracked
  // ones due for their weekly refresh (capped so they can never crowd out
  // the bills people care about). Maryland bills are the hourly check's job.
  const bills = await pollFederalBills(admin, clock, { recheckHours: TRACKED_RECHECK_HOURS, maxUntracked: MAX_UNTRACKED_PER_RUN });
  const notes: StepNote[] = [];

  // Committee meetings and the House floor schedule for Week ahead get
  // whatever time is left. The page also refreshes them when opened, so a
  // busy morning that leaves no time here costs nothing.
  // Leaves ~12 seconds for the drug board check below.
  let weekAhead: Awaited<ReturnType<typeof syncWeekAhead>> | null = null;
  if (clock.remainingMs() > 20_000) {
    try {
      weekAhead = await syncWeekAhead(admin, clock.remainingMs() - 14_000);
    } catch (err: any) {
      console.error("poll: week-ahead sync failed", err);
      notes.push({ step: "Updating the Week ahead schedule", problem: "failed", detail: String(err?.message ?? err) });
    }
  }

  // State drug affordability boards: new documents on their sites, and state
  // bills about them. The Drug boards page can also run this on demand.
  let drugBoards: Awaited<ReturnType<typeof syncDrugBoards>> | null = null;
  if (clock.remainingMs() > 6_000) {
    try {
      drugBoards = await syncDrugBoards(admin, clock.remainingMs() - 2_000);
    } catch (err: any) {
      console.error("poll: drug board sync failed", err);
      notes.push({ step: "Checking state drug board websites", problem: "failed", detail: String(err?.message ?? err) });
    }
  } else {
    notes.push({ step: "Checking state drug board websites", problem: "skipped" });
  }

  // Did yesterday's alert run go through? (It checks on this run in turn.)
  const watchdog = await checkAndAlert(admin, "notify").catch(() => null);
  const hourlyWatch = await checkAndAlert(admin, "hourly", { maxAgeHours: hourlyMaxAgeHours(new Date()) }).catch(() => null);

  // Topic discovery runs in the notify cron, which has its own time budget.
  return {
    ...bills,
    weekAhead,
    drugBoards,
    watchdog,
    hourlyWatch,
    notes,
    ms: clock.elapsedMs(),
  };
}
