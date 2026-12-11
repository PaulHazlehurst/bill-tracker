import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { EXTRA_COLUMNS, splitFresh } from "@/lib/billExtras";
import { isMarylandBillId } from "@/lib/maryland";
import { GET as actions } from "../actions/route";
import { GET as related } from "../related/route";
import { GET as cosponsors } from "../cosponsor-breakdown/route";
import { GET as committees } from "../committee-activity/route";
import { GET as hearings } from "../hearing-details/route";
import { GET as summaries } from "../summaries/route";
import { GET as lobbying } from "../lobbying-activity/route";
import { GET as record } from "../congressional-record/route";
import { GET as texts } from "../text-versions/route";
import { GET as news } from "../news/route";

// Only stale sections reach congress.gov, but a brand-new bill can need all of them.
export const maxDuration = 60;

const HANDLERS: Record<string, (req: NextRequest) => Promise<Response>> = {
  actions,
  related,
  "cosponsor-breakdown": cosponsors,
  "committee-activity": committees,
  "hearing-details": hearings,
  summaries,
  "lobbying-activity": lobbying,
  "congressional-record": record,
  "text-versions": texts,
  news,
};

// GET ?billId=&congress=&billType=&billNumber=&title=&citation=
// Everything below the fold of a federal bill page in one request: one read
// of the saved copies on the bill's row, and only the stale sections are
// refreshed (by the same code as their own routes, in parallel). The page
// used to send ten separate requests for this.
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const billId = req.nextUrl.searchParams.get("billId");
  if (!billId || isMarylandBillId(billId)) return NextResponse.json({ error: "missing bill identifier" }, { status: 400 });

  const { data: row } = await supabase.from("bills").select(EXTRA_COLUMNS).eq("id", billId).maybeSingle();
  const { fresh, stale } = splitFresh(row as Record<string, any> | null);

  const refreshed = await Promise.all(
    stale.map(async (s) => {
      try {
        const url = new URL(req.nextUrl.toString());
        url.pathname = `/api/bills/${s.path}`;
        const res = await HANDLERS[s.path](new NextRequest(url, { headers: req.headers }));
        const body = res.ok ? await res.json() : {};
        return [s.key, body?.[s.key] ?? null] as const;
      } catch {
        return [s.key, null] as const;
      }
    }),
  );

  return NextResponse.json({ ...fresh, ...Object.fromEntries(refreshed) });
}
