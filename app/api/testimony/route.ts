import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const KINDS = ["written", "sign_up", "other"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COLUMNS = "id, bill_id, kind, hearing_date, due_date, due_time, note, created_by, created_at, done_at";

async function session() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

// GET ?billId=  -> this team's deadlines for the bill, soonest first.
export async function GET(req: NextRequest) {
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const billId = req.nextUrl.searchParams.get("billId");
  if (!billId) return NextResponse.json({ error: "missing billId" }, { status: 400 });
  const { data, error } = await supabase.from("testimony_deadlines").select(COLUMNS).eq("bill_id", billId).order("due_date");
  if (error) return NextResponse.json({ deadlines: [], ready: false });
  return NextResponse.json({ deadlines: data ?? [], ready: true });
}

// POST { billId, kind, dueDate, dueTime?, hearingDate?, note? }
export async function POST(req: NextRequest) {
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { billId, kind = "written", dueDate, dueTime, hearingDate, note } = body ?? {};
  if (!billId || !KINDS.includes(kind) || !DAY.test(String(dueDate ?? ""))) return NextResponse.json({ error: "Pick a due date." }, { status: 400 });
  if (hearingDate && !DAY.test(String(hearingDate))) return NextResponse.json({ error: "That hearing date doesn't look right." }, { status: 400 });

  const { data: profile } = await supabase.from("profiles").select("organization_id").eq("id", user.id).maybeSingle();
  const orgId = profile?.organization_id ?? null;
  const { data, error } = await supabase
    .from("testimony_deadlines")
    .insert({
      organization_id: orgId,
      user_id: orgId ? null : user.id,
      bill_id: billId,
      kind,
      due_date: dueDate,
      due_time: dueTime ? String(dueTime).slice(0, 40) : null,
      hearing_date: hearingDate || null,
      note: note ? String(note).slice(0, 500) : null,
      created_by: user.id,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    const missing = /testimony_deadlines|schema cache/i.test(error.message);
    return NextResponse.json({ error: missing ? "Testimony deadlines need database update 0012 first." : error.message }, { status: missing ? 503 : 400 });
  }
  return NextResponse.json({ deadline: data });
}

// PATCH { id, done: boolean }
export async function PATCH(req: NextRequest) {
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id, done } = await req.json().catch(() => ({}));
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const { error } = await supabase
    .from("testimony_deadlines")
    .update(done ? { done_at: new Date().toISOString(), done_by: user.id } : { done_at: null, done_by: null })
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

// DELETE ?id=
export async function DELETE(req: NextRequest) {
  const { supabase, user } = await session();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const { error } = await supabase.from("testimony_deadlines").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
