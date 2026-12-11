import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { marylandRoster } from "@/lib/mdPeople";

export const maxDuration = 30;

// GET - every member of the Maryland General Assembly in the current session.
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const roster = await marylandRoster(supabase);
    if (!roster) return NextResponse.json({ error: "Maryland isn't set up yet: it needs the LegiScan key and the Maryland bill list (database update 0009).", people: [] }, { status: 503 });
    return NextResponse.json(roster);
  } catch (err: any) {
    console.error("maryland roster failed", err);
    return NextResponse.json({ error: "Couldn't reach LegiScan for the member list. Try again in a minute.", people: [] }, { status: 502 });
  }
}
