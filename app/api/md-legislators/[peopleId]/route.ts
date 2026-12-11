import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { marylandRoster, marylandSponsored } from "@/lib/mdPeople";
import { citationFor } from "@/lib/billMeta";

export const maxDuration = 30;

// GET /api/md-legislators/12345 - one Maryland legislator, the bills they
// sponsored this session, and how those line up with your team's positions.
export async function GET(_req: NextRequest, props: { params: Promise<{ peopleId: string }> }) {
  const { peopleId } = await props.params;
  const id = Number(peopleId);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "not found" }, { status: 404 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const roster = await marylandRoster(supabase);
    if (!roster) return NextResponse.json({ error: "Maryland isn't set up yet." }, { status: 503 });
    const person = roster.people.find((p) => p.peopleId === id);
    if (!person) return NextResponse.json({ error: "not found" }, { status: 404 });

    const billIds = await marylandSponsored(id, roster.year);
    const [{ data: rows }, { data: tracked }] = await Promise.all([
      billIds.length ? supabase.from("md_bills").select("bill_id, title, last_action, last_action_date").in("bill_id", billIds.slice(0, 300)) : Promise.resolve({ data: [] as any[] }),
      supabase.from("tracked_bills").select("bill_id, position").eq("user_id", user.id).like("bill_id", "md%"),
    ]);
    const position = new Map(((tracked as any[]) ?? []).map((t) => [t.bill_id, t.position ?? "none"]));
    const bills = ((rows as any[]) ?? [])
      .map((r) => ({ id: r.bill_id, citation: citationFor(r.bill_id), title: r.title, lastAction: r.last_action, lastActionDate: r.last_action_date, tracked: position.has(r.bill_id), position: position.get(r.bill_id) ?? null }))
      .sort((a, b) => Number(b.tracked) - Number(a.tracked) || String(b.lastActionDate ?? "").localeCompare(String(a.lastActionDate ?? "")));

    let aligned = 0, atOdds = 0, watching = 0;
    for (const b of bills) {
      if (!b.tracked) continue;
      if (b.position === "support") aligned++;
      else if (b.position === "oppose") atOdds++;
      else watching++;
    }
    const label = aligned && !atOdds ? "Aligned with you" : atOdds && !aligned ? "At odds with you" : aligned && atOdds ? "Mixed record" : "No overlap yet";
    return NextResponse.json({ person, year: roster.year, bills, alignment: { aligned, atOdds, watching, label } });
  } catch (err: any) {
    console.error("maryland legislator failed", err);
    return NextResponse.json({ error: "Couldn't reach LegiScan just now. Try again in a minute." }, { status: 502 });
  }
}
