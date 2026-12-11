import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { loadWeekContext, loadMeetings, loadDeadlines, loadBoardItems, loadMarylandHearingBills, loadTestimonyDeadlines } from "@/lib/weekData";
import { TESTIMONY_KIND_LABELS, type TestimonyKind } from "@/lib/testimony";
import { citationFor } from "@/lib/billMeta";
import { STATE_NAMES } from "@/lib/drugBoards";
import { buildWeek, reasonsFor } from "@/lib/weekAhead";
import { weekMonday, addDays } from "@/lib/houseFloor";
import { buildIcs, type IcsEvent } from "@/lib/ics";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /api/calendar/feed/<token>.ics - a calendar app subscribes to this.
// No login (calendar apps can't sign in); the unguessable token in the link
// is the key, and it can be reset from the Week ahead page. Only meetings
// that touch the person's bills, clients or topics are included, for the
// last week and the next four.
export async function GET(_req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const token = params.token.replace(/\.ics$/i, "");
  if (!/^[0-9a-f-]{36}$/i.test(token)) return new NextResponse("Not found", { status: 404 });

  const admin = createAdminClient();
  const { data: feed } = await admin.from("calendar_feeds").select("user_id").eq("token", token).maybeSingle();
  if (!feed) return new NextResponse("This calendar link was reset. Copy the new one from Week ahead.", { status: 404 });

  const ctx = await loadWeekContext(admin, feed.user_id);
  const start = addDays(weekMonday(), -7);
  const [{ rows }, maryland] = await Promise.all([loadMeetings(admin, start, 35), loadMarylandHearingBills(admin, start, addDays(start, 34))]);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";

  const events: IcsEvent[] = [];
  for (let w = 0; w < 5; w++) {
    const view = buildWeek(addDays(start, w * 7), rows, [], ctx, "mine", maryland);
    for (const day of view.days) {
      for (const e of day.events) {
        if (!e.startsAt) continue;
        const why = reasonsFor(e);
        events.push({
          uid: `${e.id.startsWith("md-") ? "" : "meeting-"}${e.id}@billtracker`,
          title: `${e.kind}: ${e.title}`,
          start: e.startsAt,
          durationMinutes: 120,
          location: e.location,
          description: [e.chamber === "Maryland General Assembly" ? "Maryland General Assembly" : "", e.committees.join("; "), e.bills.length ? `Bills: ${e.bills.map((b) => b.citation).join(", ")}` : "", why.join(". "), e.url].filter(Boolean).join("\n"),
          url: e.url || null,
          cancelled: e.status === "Canceled" || e.status === "Postponed",
        });
      }
    }
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  for (const d of await loadDeadlines(admin, ctx, feed.user_id, today, 60)) {
    events.push({
      uid: `comment-deadline-${d.id}@billtracker`,
      title: `Comments close: ${d.title}`,
      allDay: d.closes,
      description: [d.agency, `Matches your topic: ${d.topic}`, d.url].filter(Boolean).join("\n"),
      url: d.url ?? `${appUrl}/regulations`,
    });
  }

  // Testimony and witness sign-up deadlines the team added.
  for (const t of await loadTestimonyDeadlines(admin, ctx, feed.user_id, today, addDays(today, 60))) {
    if (t.done) continue;
    events.push({
      uid: `testimony-${t.id}@billtracker`,
      title: `${citationFor(t.billId)}: ${TESTIMONY_KIND_LABELS[t.kind as TestimonyKind] ?? "Deadline"}${t.time ? ` (${t.time})` : ""}`,
      allDay: t.due,
      description: [t.note, `${appUrl}/bill/${t.billId}`].filter(Boolean).join("\n"),
      url: `${appUrl}/bill/${t.billId}`,
    });
  }

  // State drug affordability board meetings and deadlines.
  for (const item of await loadBoardItems(admin, today, addDays(today, 45))) {
    const kind = item.kind === "comment_deadline" ? "Comments due" : item.kind === "hearing" ? "Hearing" : "Meeting";
    events.push({
      uid: `drug-board-${item.id}@billtracker`,
      title: `${STATE_NAMES[item.state] ?? item.state} drug board: ${item.kind === "meeting" && /meeting/i.test(item.title) ? item.title : `${kind}: ${item.title}`}${item.time ? ` (${item.time})` : ""}`,
      allDay: item.day,
      description: [item.source === "website" ? "From the board's website." : "Added by your team.", item.url].filter(Boolean).join("\n"),
      url: item.url,
    });
  }

  return new NextResponse(buildIcs(events, { name: "Bill Tracker: your week" }), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="bill-tracker.ics"',
      "Cache-Control": "private, max-age=900",
    },
  });
}
