import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ACTIVITY_KINDS } from "@/lib/clientMonthly";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COLUMNS = "id, occurred_on, kind, summary, bill_id, created_by, created_at";

async function setup(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { id, supabase, user };
}

// GET ?since=YYYY-MM-DD - the client's activity log, newest first (team only).
export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id, supabase, user } = await setup(props);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const since = req.nextUrl.searchParams.get("since");
  let q = supabase.from("client_activities").select(COLUMNS).eq("client_id", id).order("occurred_on", { ascending: false }).order("created_at", { ascending: false }).limit(200);
  if (since && DAY.test(since)) q = q.gte("occurred_on", since);
  const { data, error } = await q;
  if (error) return NextResponse.json({ activities: [], ready: false });
  return NextResponse.json({ activities: data ?? [], ready: true });
}

// POST { occurredOn, kind, summary, billId? }
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id, supabase, user } = await setup(props);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { occurredOn, kind, summary, billId } = await req.json().catch(() => ({}));
  const text = String(summary ?? "").trim().slice(0, 1000);
  if (!DAY.test(String(occurredOn ?? "")) || !ACTIVITY_KINDS.includes(kind) || !text) return NextResponse.json({ error: "Add a date, a type and what happened." }, { status: 400 });
  const { data, error } = await supabase
    .from("client_activities")
    .insert({ client_id: id, occurred_on: occurredOn, kind, summary: text, bill_id: billId || null, created_by: user.id })
    .select(COLUMNS)
    .single();
  if (error) {
    const missing = /client_activities|schema cache/i.test(error.message);
    return NextResponse.json({ error: missing ? "The activity log needs database update 0013 first." : "Couldn't save that. Is this one of your team's clients?" }, { status: missing ? 503 : 400 });
  }
  return NextResponse.json({ activity: data });
}

// DELETE ?activityId=
export async function DELETE(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id, supabase, user } = await setup(props);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const activityId = req.nextUrl.searchParams.get("activityId");
  if (!activityId) return NextResponse.json({ error: "missing activityId" }, { status: 400 });
  const { error } = await supabase.from("client_activities").delete().eq("id", activityId).eq("client_id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
