import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const VALID = ["support", "oppose", "watching", "none"];

// POST { billId, position }
// On a team, this sets the FIRM's position on the bill (team_positions,
// migration 0011), and the database copies it onto every teammate's tracked
// row. Not on a team (or before 0011 is run): sets your own position, as
// before. RLS keeps both to your own team / your own rows.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { billId, position } = await req.json();
  if (!billId || !VALID.includes(position)) {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const { data: profile } = await supabase.from("profiles").select("organization_id").eq("id", user.id).maybeSingle();
  const orgId: string | null = profile?.organization_id ?? null;

  if (orgId) {
    const setAt = new Date().toISOString();
    const { error } = await supabase
      .from("team_positions")
      .upsert({ organization_id: orgId, bill_id: billId, position, set_by: user.id, set_at: setAt }, { onConflict: "organization_id,bill_id" });
    if (!error) {
      // Your own row too, so the screen is right even if the copy is a beat behind.
      await supabase.from("tracked_bills").update({ position }).eq("bill_id", billId).eq("user_id", user.id);
      return NextResponse.json({ ok: true, team: true, setBy: user.id, setAt });
    }
    // Table missing (0011 not run yet): fall through to the old behaviour.
    if (!/team_positions|schema cache|does not exist/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
  }

  const { error } = await supabase
    .from("tracked_bills")
    .update({ position })
    .eq("bill_id", billId)
    .eq("user_id", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true, team: false });
}
