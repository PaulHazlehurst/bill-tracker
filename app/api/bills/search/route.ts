import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { searchBillsRanked } from "@/lib/congress-api";
import { readCache, writeCache, isFresh } from "@/lib/sharedCache";

const SEARCH_TTL_MS = 6 * 3_600_000;
import { marylandBillId, parseMarylandNumber, scoreMatch, searchWords } from "@/lib/maryland";

export const maxDuration = 30;

// GET ?q=...&scope=us|md - keyword or bill-number search.
//
// Congress (default): searches the full text of every bill in the current
// Congress (GovInfo) plus recently updated bill titles (congress.gov),
// ranked so bills that are clearly about the query come first. Each result
// says why it matched.
//
// Maryland (scope=md): searches the titles and descriptions of every bill in
// the current General Assembly session, from the hourly LegiScan list. No
// outside call, so it's instant. "HB 1234" jumps straight to that bill.
export async function GET(req: NextRequest) {
  // Require a signed-in session before spending API quota on a search.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const q = req.nextUrl.searchParams.get("q");
  if (!q || q.trim().length < 2) return NextResponse.json({ error: "Type at least two letters." }, { status: 400 });
  const { data: tracked } = await supabase.from("tracked_bills").select("bill_id").eq("user_id", user.id);
  const mine = new Set((tracked ?? []).map((r) => r.bill_id));

  if (req.nextUrl.searchParams.get("scope") === "md") return searchMaryland(supabase, q.trim(), mine);

  try {
    // Teammates often search the same issues; one shared copy of each search
    // for 6 hours saves about five congress.gov / GovInfo calls each time.
    // Partial results (a source was down) aren't saved.
    const key = `search:us:${q.trim().toLowerCase().replace(/\s+/g, " ")}`;
    const hit = await readCache<{ results: Awaited<ReturnType<typeof searchBillsRanked>>["results"] }>(key);
    let results: Awaited<ReturnType<typeof searchBillsRanked>>["results"];
    let failed: unknown[] = [];
    let passes = 0;
    if (hit && isFresh(hit.fetchedAt, SEARCH_TTL_MS)) {
      results = hit.value.results;
    } else {
      ({ results, failed, passes } = await searchBillsRanked(q.trim(), { recentPages: 1, limit: 30 }));
      if (failed.length === 0) await writeCache(key, { results });
    }
    const bills = results.map((r) => ({ ...r, id: `${r.type.toLowerCase()}-${r.number}-${r.congress}`, tracked: mine.has(`${r.type.toLowerCase()}-${r.number}-${r.congress}`) }));
    return NextResponse.json({ bills, partial: failed.length > 0 && failed.length < passes });
  } catch (err) {
    console.error("bill search failed", err);
    return NextResponse.json({ error: "Search is unavailable right now. Try again in a minute." }, { status: 502 });
  }
}

const MD_COLUMNS = "bill_id, bill_number, session_year, title, description, last_action, last_action_date";

async function searchMaryland(supabase: any, q: string, mine: Set<string>) {
  // Newest session we have.
  const { data: latest, error } = await supabase.from("md_bills").select("session_year").order("session_year", { ascending: false }).limit(1);
  if (error) return NextResponse.json({ error: "Maryland bills aren't set up yet. An admin needs to run database update 0009 and add the LegiScan key." }, { status: 503 });
  const year = latest?.[0]?.session_year as number | undefined;
  if (!year) return NextResponse.json({ error: "Maryland's bill list hasn't loaded yet. It refreshes every hour on weekdays." }, { status: 503 });

  const toResult = (r: any, reasons: string[] = []) => {
    const id = r.bill_id as string;
    const [type, number] = id.split("-");
    return { id, congress: r.session_year, type, number, title: r.title, date: r.last_action_date, reasons, tracked: mine.has(id) };
  };

  // A bill number goes straight to that bill.
  const asNumber = parseMarylandNumber(q);
  if (asNumber) {
    const id = marylandBillId(q, year)!;
    const { data } = await supabase.from("md_bills").select(MD_COLUMNS).eq("bill_id", id).limit(1);
    return NextResponse.json({ bills: (data ?? []).map((r: any) => toResult(r, ["Bill number"])), session: year });
  }

  const words = searchWords(q);
  if (words.length === 0) return NextResponse.json({ bills: [], session: year });
  // Narrow in the database on the rarest-looking (longest) word, then make
  // sure every word matches and rank here.
  const anchor = [...words].sort((a, b) => b.length - a.length)[0].replace(/[%_]/g, "");
  const { data, error: searchError } = await supabase
    .from("md_bills")
    .select(MD_COLUMNS)
    .eq("session_year", year)
    .or(`title.ilike.%${anchor}%,description.ilike.%${anchor}%`)
    .limit(1000);
  if (searchError) return NextResponse.json({ error: "Search is unavailable right now. Try again in a minute." }, { status: 502 });

  const ranked = ((data as any[]) ?? [])
    .map((r) => ({ r, score: scoreMatch(r, words) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || String(b.r.last_action_date ?? "").localeCompare(String(a.r.last_action_date ?? "")))
    .slice(0, 40)
    .map(({ r }) => toResult(r, [r.last_action ? `Latest: ${r.last_action}` : ""].filter(Boolean)));
  return NextResponse.json({ bills: ranked, session: year });
}
