import { NextRequest, NextResponse } from "next/server";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { notify } from "@/lib/notifications";
import { citationFor } from "@/lib/billMeta";
import { displayName } from "@/lib/team";

// POST { billId, ownerId | null }
// Sets (or clears) which teammate handles a bill for the team (migration
// 0013). The new owner gets a bell notification and phone push. RLS only
// allows owners on your own team.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { billId, ownerId } = await req.json().catch(() => ({}));
  if (!billId) return NextResponse.json({ error: "missing billId" }, { status: 400 });

  const { data: profile } = await supabase.from("profiles").select("organization_id, full_name, email").eq("id", user.id).maybeSingle();
  const orgId = profile?.organization_id;
  if (!orgId) return NextResponse.json({ error: "Bill owners are for teams. Join or create a team first." }, { status: 400 });

  if (!ownerId) {
    const { error } = await supabase.from("bill_owners").delete().eq("organization_id", orgId).eq("bill_id", billId);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true, ownerId: null });
  }

  const { error } = await supabase
    .from("bill_owners")
    .upsert({ organization_id: orgId, bill_id: billId, owner_id: ownerId, assigned_by: user.id, assigned_at: new Date().toISOString() }, { onConflict: "organization_id,bill_id" });
  if (error) {
    const missing = /bill_owners|schema cache/i.test(error.message);
    return NextResponse.json({ error: missing ? "Bill owners need database update 0013 first." : "That person isn't on your team." }, { status: missing ? 503 : 400 });
  }

  if (ownerId !== user.id && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const admin = createAdminClient();
      const { data: bill } = await admin.from("bills").select("title").eq("id", billId).maybeSingle();
      await notify(admin, [{
        userId: ownerId,
        kind: "task",
        title: `${displayName(profile ?? {})} asked you to handle ${citationFor(billId)}`,
        body: bill?.title ?? null,
        url: `/bill/${billId}`,
        dedupeKey: `owner:${billId}:${new Date().toISOString().slice(0, 16)}`,
      }]);
    } catch (err) {
      console.error("owner notification failed", err);
    }
  }
  return NextResponse.json({ ok: true, ownerId });
}
