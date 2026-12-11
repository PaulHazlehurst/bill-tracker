// The extra sections of a federal bill page (actions, cosponsors, related
// bills, committees, hearings, summaries, lobbying, Congressional Record,
// text versions, news). Each is saved on the bill's row and shared by
// everyone; this says which saved copies are still fresh, so the page can get
// all of them in one request and only the stale ones go to congress.gov.
//
// The keep-times match each section's own route (app/api/bills/<path>).
// Pure: no I/O. Tested in tests/billExtras.test.ts.

const DAY = 86_400_000;

export type ExtraSection = {
  /** The route under /api/bills/ that refreshes it. */
  path: string;
  /** Key in that route's JSON answer. */
  key: string;
  column: string;
  fetchedColumn: string;
  ttlMs: number;
  /** True when an empty saved value still counts (the route returns `?? []`). */
  emptyOk: boolean;
};

export const EXTRA_SECTIONS: ExtraSection[] = [
  { path: "actions", key: "actions", column: "actions_cache", fetchedColumn: "actions_fetched_at", ttlMs: 7 * DAY, emptyOk: false },
  { path: "related", key: "related", column: "related_bills", fetchedColumn: "related_bills_fetched_at", ttlMs: 7 * DAY, emptyOk: false },
  { path: "cosponsor-breakdown", key: "breakdown", column: "cosponsor_breakdown", fetchedColumn: "cosponsor_breakdown_fetched_at", ttlMs: 7 * DAY, emptyOk: false },
  { path: "committee-activity", key: "committees", column: "committee_activity", fetchedColumn: "committee_activity_fetched_at", ttlMs: 7 * DAY, emptyOk: false },
  { path: "hearing-details", key: "hearings", column: "hearing_details", fetchedColumn: "hearing_details_fetched_at", ttlMs: 14 * DAY, emptyOk: false },
  { path: "summaries", key: "summaries", column: "summaries", fetchedColumn: "summaries_fetched_at", ttlMs: 7 * DAY, emptyOk: false },
  { path: "lobbying-activity", key: "filings", column: "lobbying_activity", fetchedColumn: "lobbying_activity_fetched_at", ttlMs: 7 * DAY, emptyOk: true },
  { path: "congressional-record", key: "mentions", column: "congressional_record_mentions", fetchedColumn: "congressional_record_mentions_fetched_at", ttlMs: 7 * DAY, emptyOk: true },
  { path: "text-versions", key: "versions", column: "text_versions", fetchedColumn: "text_versions_fetched_at", ttlMs: 3 * DAY, emptyOk: true },
  { path: "news", key: "items", column: "news_items", fetchedColumn: "news_items_fetched_at", ttlMs: 6 * 3_600_000, emptyOk: true },
];

export const EXTRA_COLUMNS = EXTRA_SECTIONS.flatMap((s) => [s.column, s.fetchedColumn]).join(", ");

/** Splits sections into saved answers that are still fresh and ones that need a refresh. */
export function splitFresh(row: Record<string, any> | null | undefined, now = Date.now()): { fresh: Record<string, unknown>; stale: ExtraSection[] } {
  const fresh: Record<string, unknown> = {};
  const stale: ExtraSection[] = [];
  for (const s of EXTRA_SECTIONS) {
    const at = row?.[s.fetchedColumn] ? new Date(row[s.fetchedColumn]).getTime() : NaN;
    const value = row?.[s.column];
    const ok = Number.isFinite(at) && now - at < s.ttlMs && (s.emptyOk || (value !== null && value !== undefined));
    if (ok) fresh[s.key] = value ?? [];
    else stale.push(s);
  }
  return { fresh, stale };
}
