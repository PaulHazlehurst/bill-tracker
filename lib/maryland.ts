// Maryland General Assembly bills, from LegiScan.
//
// Maryland bills live in the same `bills` table as federal ones so tracking,
// positions, clients, the bell, push, email, texts, CSV export and Insights
// all work on them with no extra code. They're told apart by their id:
//
//   federal:   hr-1234-119      (type - number - Congress)
//   Maryland:  mdhb-1234-2027   ("md" + HB/SB/HJ/SJ/HR/SR - number - session year)
//
// `bills.congress` holds the session year for Maryland rows and `bill_type`
// holds "mdhb" etc. `raw_snapshot` holds LegiScan's bill record (getBill).
//
// Field names below were checked against two independent LegiScan clients
// (legiscan-ts 3.0.2 and legiscan 1.1.0 on npm), since LegiScan's own manual
// PDF isn't reachable from here. Everything is read defensively: a missing
// field means "unknown", never a crash.
//
// Pure: no I/O, safe on server and client. Tested in tests/maryland.test.ts.

import { STAGE_LABELS, stageRank } from "@/lib/billStage";

export const MD_TYPES: Record<string, string> = {
  hb: "HB",
  sb: "SB",
  hj: "HJ",
  sj: "SJ",
  hr: "HR",
  sr: "SR",
};

const ID_RX = /^md(hb|sb|hj|sj|hr|sr)-(\d{1,5})-(\d{4})$/;

export function isMarylandBillId(id: string | null | undefined): boolean {
  return !!id && ID_RX.test(id);
}

/** "mdhb-1234-2027" -> { type: "hb", number: 1234, year: 2027 } */
export function parseMarylandBillId(id: string): { type: string; number: number; year: number } | null {
  const m = ID_RX.exec(id);
  return m ? { type: m[1], number: Number(m[2]), year: Number(m[3]) } : null;
}

/** "HB1234", "HB 1234", "hb0012", "S.B. 5" -> { type: "hb", number: 1234 } */
export function parseMarylandNumber(input: string | null | undefined): { type: string; number: number } | null {
  const compact = String(input ?? "").toLowerCase().replace(/[.\s]/g, "");
  const m = /^(hb|sb|hj|sj|hr|sr)0*(\d{1,5})$/.exec(compact);
  return m ? { type: m[1], number: Number(m[2]) } : null;
}

export function marylandBillId(billNumber: string, year: number): string | null {
  const p = parseMarylandNumber(billNumber);
  return p && Number.isFinite(year) ? `md${p.type}-${p.number}-${year}` : null;
}

/** Which chamber a Maryland bill started in. */
export function marylandOrigin(type: string): "House" | "Senate" {
  return type.toLowerCase().replace(/^md/, "").startsWith("s") ? "Senate" : "House";
}

/** LegiScan's page for the bill (always works; the official link is in raw.state_link). */
export function legiscanUrl(id: string): string | null {
  const p = parseMarylandBillId(id);
  return p ? `https://legiscan.com/MD/bill/${MD_TYPES[p.type]}${p.number}/${p.year}` : null;
}

// ── Stage ─────────────────────────────────────────────────────────────
// LegiScan status / progress codes: 1 Introduced, 2 Engrossed (passed the
// first chamber), 3 Enrolled (passed both), 4 Passed (signed), 5 Vetoed,
// 6 Failed, 7 Veto override, 8 Chaptered (law), 9 Referred to committee,
// 10 Favorable committee report, 11 Unfavorable committee report.

export function marylandStage(raw: any, type?: string): string {
  const t = (type ?? parseMarylandNumber(raw?.bill_number)?.type ?? "hb").replace(/^md/, "");
  const status = Number(raw?.status ?? 0);
  const events = new Set<number>((Array.isArray(raw?.progress) ? raw.progress : []).map((p: any) => Number(p?.event)));
  const resolution = t === "hj" || t === "sj" || t === "hr" || t === "sr";
  const simple = t === "hr" || t === "sr";

  if (events.has(8) || events.has(7) || status === 4) return resolution ? "agreed" : "enacted";
  if (status === 5) return "vetoed";
  if (status === 6 || events.has(11)) return "failed";
  if (status === 3) return resolution ? "agreed" : "passed_both";
  if (status === 2) return simple ? "agreed" : marylandOrigin(t) === "House" ? "passed_house" : "passed_senate";
  if (events.has(10)) return "reported";
  if (events.has(9) || (Array.isArray(raw?.referrals) && raw.referrals.length > 0)) return "committee";
  return "introduced";
}

// ── Reading a LegiScan bill record ────────────────────────────────────

export type MdHistory = { date: string; action: string; chamber: string | null; major: boolean };
export type MdHearing = { date: string; time: string | null; location: string | null; description: string; type: string };
export type MdDocument = { kind: "text" | "supplement" | "amendment"; label: string; date: string | null; url: string | null };
export type MdSponsor = { name: string; role: string | null; party: string | null; district: string | null; primary: boolean; committee: boolean; peopleId: number | null };

const CHAMBER: Record<string, string> = { H: "House", S: "Senate", A: "House", J: "Joint" };

function day(d: any): string | null {
  const s = String(d ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) && !s.startsWith("0000") ? s.slice(0, 10) : null;
}

/** Full action history, newest first. */
export function marylandHistory(raw: any): MdHistory[] {
  const list = Array.isArray(raw?.history) ? raw.history : [];
  return list
    .map((h: any) => ({
      date: day(h?.date) ?? "",
      action: String(h?.action ?? "").trim(),
      chamber: CHAMBER[String(h?.chamber ?? "").toUpperCase()] ?? null,
      major: !!Number(h?.importance ?? 0),
    }))
    .filter((h: MdHistory) => h.action)
    .reverse()
    .sort((a: MdHistory, b: MdHistory) => b.date.localeCompare(a.date));
}

/** Hearings and other scheduled events, soonest first. */
export function marylandHearings(raw: any): MdHearing[] {
  const list = Array.isArray(raw?.calendar) ? raw.calendar : [];
  return list
    .map((c: any) => ({
      date: day(c?.date) ?? "",
      time: c?.time ? String(c.time) : null,
      location: c?.location ? String(c.location) : null,
      description: String(c?.description ?? "").trim(),
      type: String(c?.type ?? "Hearing"),
    }))
    .filter((c: MdHearing) => c.date)
    .sort((a: MdHearing, b: MdHearing) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`));
}

export function upcomingHearings(raw: any, now = new Date()): MdHearing[] {
  const today = isoDay(now);
  return marylandHearings(raw).filter((h) => h.date >= today);
}

/** Bill text versions, fiscal and policy notes, amendments: newest first, official links preferred. */
export function marylandDocuments(raw: any): MdDocument[] {
  const out: MdDocument[] = [];
  for (const t of Array.isArray(raw?.texts) ? raw.texts : []) {
    out.push({ kind: "text", label: String(t?.type ?? "Bill text"), date: day(t?.date), url: t?.state_link || t?.url || null });
  }
  for (const s of Array.isArray(raw?.supplements) ? raw.supplements : []) {
    out.push({ kind: "supplement", label: String(s?.type ?? s?.title ?? "Supplement"), date: day(s?.date), url: s?.state_link || s?.url || null });
  }
  for (const a of Array.isArray(raw?.amendments) ? raw.amendments : []) {
    const adopted = Number(a?.adopted ?? 0) ? " (adopted)" : "";
    out.push({ kind: "amendment", label: `Amendment: ${String(a?.title ?? a?.description ?? "").trim() || "untitled"}${adopted}`, date: day(a?.date), url: a?.state_link || a?.url || null });
  }
  return out.sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
}

export function marylandSponsors(raw: any): MdSponsor[] {
  const list = Array.isArray(raw?.sponsors) ? raw.sponsors : [];
  return list
    .map((s: any) => ({
      name: String(s?.name ?? "").trim(),
      role: s?.role ? String(s.role) : null,
      party: s?.party ? String(s.party) : null,
      district: s?.district ? String(s.district) : null,
      primary: Number(s?.sponsor_type_id) === 1 || Number(s?.sponsor_order) === 1,
      committee: !!Number(s?.committee_sponsor ?? 0),
      peopleId: Number(s?.people_id) > 0 ? Number(s.people_id) : null,
    }))
    .filter((s: MdSponsor) => s.name)
    .sort((a: MdSponsor, b: MdSponsor) => Number(b.primary) - Number(a.primary));
}

/** The committee the bill is waiting in, if any. */
export function pendingCommittee(raw: any): string | null {
  const c = raw?.committee;
  const one = Array.isArray(c) ? c[0] : c;
  const name = one?.name ? String(one.name) : "";
  if (!name) return null;
  const chamber = CHAMBER[String(one?.chamber ?? "").toUpperCase()];
  return chamber ? `${chamber} ${name}` : name;
}

// ── The row we store, and what changed ────────────────────────────────

/** Columns for the `bills` table from a LegiScan getBill record. */
export function marylandBillRow(id: string, raw: any, now = new Date()): Record<string, unknown> {
  const p = parseMarylandBillId(id);
  if (!p) throw new Error(`not a Maryland bill id: ${id}`);
  const history = marylandHistory(raw);
  const latest = history[0];
  const stage = marylandStage(raw, p.type);
  return {
    id,
    congress: p.year,
    bill_type: `md${p.type}`,
    bill_number: p.number,
    title: String(raw?.title || raw?.description || `${MD_TYPES[p.type]} ${p.number}`).trim(),
    latest_action: latest?.action ?? null,
    latest_action_date: latest?.date || null,
    status_stage: stage,
    progress_pct: PROGRESS[stage] ?? 8,
    congress_url: raw?.state_link || legiscanUrl(id),
    raw_snapshot: raw,
    // Federal-only extras. An empty list (not null) also stops topic
    // discovery from trying to fetch "related bills" for these from congress.gov.
    related_bills: [],
    last_polled_at: now.toISOString(),
  };
}

const PROGRESS: Record<string, number> = {
  introduced: 10, committee: 25, reported: 40, passed_house: 55, passed_senate: 55, passed_both: 80, agreed: 100, enacted: 100, vetoed: 90, failed: 100,
};

export type MdEvent = {
  bill_id: string;
  event_type: "status_change" | "new_action" | "hearing_scheduled" | "text_published" | "fiscal_note";
  summary: string;
  action_date?: string | null;
  details?: Record<string, unknown>;
};

const MAX_ACTIONS = 6;

/**
 * What changed between two LegiScan records for the same bill. Nothing for a
 * bill seen for the first time (that isn't news, it's the starting point).
 */
export function marylandChanges(id: string, before: any, after: any, now = new Date()): MdEvent[] {
  if (!before || !after) return [];
  const events: MdEvent[] = [];
  const p = parseMarylandBillId(id);
  const type = p?.type ?? "hb";

  // New actions (history entries we hadn't seen), newest first.
  const seen = new Set(marylandHistory(before).map((h) => `${h.date}|${h.action.toLowerCase()}`));
  const fresh = marylandHistory(after).filter((h) => !seen.has(`${h.date}|${h.action.toLowerCase()}`));
  const fromStage = marylandStage(before, type);
  const toStage = marylandStage(after, type);
  const moved = toStage !== fromStage && stageRank(toStage) >= stageRank(fromStage);
  // The bill's move is pinned on the newest major action, or the newest one.
  const moveIdx = moved ? Math.max(0, fresh.findIndex((h) => h.major)) : -1;
  fresh.slice(0, MAX_ACTIONS).forEach((h, i) => {
    const where = h.chamber && h.chamber !== "Joint" ? `${h.chamber}: ` : "";
    const isMove = i === moveIdx;
    events.push({
      bill_id: id,
      event_type: isMove ? "status_change" : "new_action",
      summary: isMove ? `${STAGE_LABELS[toStage] ?? toStage}: ${where}${h.action}` : `${where}${h.action}`,
      action_date: h.date || null,
      details: isMove ? { from: fromStage, to: toStage } : undefined,
    });
  });
  if (fresh.length > MAX_ACTIONS) events[events.length - 1].details = { ...(events[events.length - 1].details ?? {}), moreActions: fresh.length - MAX_ACTIONS };
  if (moved && fresh.length === 0) {
    events.push({ bill_id: id, event_type: "status_change", summary: STAGE_LABELS[toStage] ?? toStage, action_date: day(after?.status_date), details: { from: fromStage, to: toStage } });
  }

  // Newly scheduled hearings that haven't happened yet.
  const today = isoDay(now);
  const hearingKey = (h: MdHearing) => `${h.date}|${h.time ?? ""}|${h.description.toLowerCase()}`;
  const knownHearings = new Set(marylandHearings(before).map(hearingKey));
  for (const h of marylandHearings(after)) {
    if (h.date < today || knownHearings.has(hearingKey(h))) continue;
    events.push({
      bill_id: id,
      event_type: "hearing_scheduled",
      summary: `${h.type || "Hearing"} scheduled ${prettyDay(h.date)}${h.time ? ` at ${h.time}` : ""}${h.location ? `, ${h.location}` : ""}`,
      action_date: h.date,
      details: { date: h.date, time: h.time, location: h.location, description: h.description },
    });
  }

  // New bill text, and fiscal and policy notes.
  const docKey = (d: any) => String(d?.doc_id ?? d?.supplement_id ?? d?.url ?? "");
  const oldTexts = new Set((Array.isArray(before?.texts) ? before.texts : []).map(docKey));
  for (const t of Array.isArray(after?.texts) ? after.texts : []) {
    if (oldTexts.has(docKey(t))) continue;
    const label = String(t?.type ?? "");
    const fiscal = /fiscal/i.test(label);
    events.push({
      bill_id: id,
      event_type: fiscal ? "fiscal_note" : "text_published",
      summary: fiscal ? "Fiscal and policy note published" : `New bill text published${label ? `: ${label}` : ""}`,
      action_date: day(t?.date),
      details: { url: t?.state_link || t?.url || null },
    });
  }
  const oldSupps = new Set((Array.isArray(before?.supplements) ? before.supplements : []).map(docKey));
  for (const s of Array.isArray(after?.supplements) ? after.supplements : []) {
    if (oldSupps.has(docKey(s))) continue;
    const label = String(s?.type ?? s?.title ?? "Supplement");
    events.push({
      bill_id: id,
      event_type: /fiscal/i.test(label) ? "fiscal_note" : "text_published",
      summary: /fiscal/i.test(label) ? "Fiscal and policy note published" : `${label} published`,
      action_date: day(s?.date),
      details: { url: s?.state_link || s?.url || null },
    });
  }
  return events;
}

// ── The session master list ───────────────────────────────────────────

export type MasterListRow = {
  legiscan_bill_id: number;
  bill_id: string;
  bill_number: string;
  session_id: number | null;
  session_year: number;
  title: string;
  description: string | null;
  status: number | null;
  status_date: string | null;
  last_action: string | null;
  last_action_date: string | null;
  change_hash: string;
  legiscan_url: string | null;
};

export type MasterList = {
  session: { id: number | null; year: number; name: string | null; special: boolean; sineDie: boolean };
  bills: MasterListRow[];
};

/**
 * LegiScan's getMasterList response -> one row per bill. The list is an
 * object keyed "0", "1", ... plus a "session" entry. Special sessions are
 * skipped for now (their bill numbers repeat the regular session's).
 */
export function parseMasterList(json: any): MasterList | null {
  const ml = json?.masterlist;
  if (!ml || typeof ml !== "object") return null;
  const s = ml.session ?? {};
  const year = Number(s.year_start ?? s.year_end);
  if (!Number.isFinite(year) || year < 2000) return null;
  const session = {
    id: Number.isFinite(Number(s.session_id)) ? Number(s.session_id) : null,
    year,
    name: s.session_name ? String(s.session_name) : s.session_title ? String(s.session_title) : null,
    special: !!Number(s.special ?? 0),
    sineDie: !!Number(s.sine_die ?? 0),
  };
  const bills: MasterListRow[] = [];
  for (const key of Object.keys(ml)) {
    if (!/^\d+$/.test(key)) continue;
    const b = ml[key];
    const number = String(b?.number ?? b?.bill_number ?? "");
    const id = marylandBillId(number, year);
    if (!id || !b?.bill_id || !b?.change_hash) continue;
    const p = parseMarylandNumber(number)!;
    bills.push({
      legiscan_bill_id: Number(b.bill_id),
      bill_id: id,
      bill_number: `${MD_TYPES[p.type]} ${p.number}`,
      session_id: session.id,
      session_year: year,
      title: String(b.title || b.description || number).trim(),
      description: b.description ? String(b.description).trim() : null,
      status: Number.isFinite(Number(b.status)) ? Number(b.status) : null,
      status_date: day(b.status_date),
      last_action: b.last_action ? String(b.last_action) : null,
      last_action_date: day(b.last_action_date),
      change_hash: String(b.change_hash),
      legiscan_url: b.url ? String(b.url) : null,
    });
  }
  return { session, bills };
}

// ── Search over the stored master list ────────────────────────────────

/** Words worth matching on: lower-case, 3+ letters, minus filler. */
export function searchWords(q: string): string[] {
  const STOP = new Set(["the", "and", "for", "with", "act", "bill", "maryland", "from", "that", "this"]);
  return Array.from(new Set(q.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w))));
}

/** How well a stored bill matches: every word must appear; title hits count double. */
export function scoreMatch(row: { title: string; description: string | null }, words: string[]): number {
  if (words.length === 0) return 0;
  const title = row.title.toLowerCase();
  const desc = (row.description ?? "").toLowerCase();
  let score = 0;
  for (const w of words) {
    if (title.includes(w)) score += 2;
    else if (desc.includes(w)) score += 1;
    else return 0;
  }
  return score;
}

/**
 * Maryland bills worth suggesting for a topic: every word of the topic
 * must appear, and at least one in the title (description-only matches are
 * too loose to suggest unasked). Best first. Pure.
 */
export function marylandTopicMatches<T extends { bill_id: string; title: string; description: string | null; last_action_date?: string | null }>(rows: T[], topic: string, limit = 4): { row: T; score: number; reason: string }[] {
  const words = searchWords(topic);
  if (!words.length) return [];
  return rows
    .map((row) => ({ row, score: scoreMatch(row, words) }))
    .filter((x) => x.score > words.length)
    .sort((a, b) => b.score - a.score || String(b.row.last_action_date ?? "").localeCompare(String(a.row.last_action_date ?? "")))
    .slice(0, limit)
    .map(({ row, score }) => {
      const inTitle = words.filter((w) => row.title.toLowerCase().includes(w));
      return { row, score, reason: `Maryland bill · title mentions ${inTitle.join(", ")}` };
    });
}

// ── Maryland legislators (LegiScan getSessionPeople / getSponsoredList) ──

export type MdPerson = { peopleId: number; name: string; party: string | null; chamber: "House" | "Senate" | null; district: string | null };

/** "HD-012" / "SD-12A" -> "12" / "12A" */
function districtLabel(d: any): string | null {
  const m = /(\d+[A-Z]?)\s*$/i.exec(String(d ?? ""));
  return m ? m[1].replace(/^0+(?=\d)/, "").toUpperCase() : null;
}

function personFrom(p: any): MdPerson | null {
  const peopleId = Number(p?.people_id);
  const name = String(p?.name ?? "").trim();
  if (!Number.isFinite(peopleId) || peopleId <= 0 || !name) return null;
  const role = String(p?.role ?? "").toLowerCase();
  const chamber = role.startsWith("sen") ? "Senate" : role.startsWith("rep") || role.startsWith("del") ? "House" : null;
  return { peopleId, name, party: p?.party ? String(p.party) : null, chamber, district: districtLabel(p?.district) };
}

/** Everyone in a session, from getSessionPeople. Committees (LegiScan lists them as sponsors too) are left out. */
export function parseSessionPeople(json: any): MdPerson[] {
  const list = json?.sessionpeople?.people ?? json?.people ?? [];
  const arr: any[] = Array.isArray(list) ? list : Object.values(list ?? {});
  return arr
    .filter((p) => !Number(p?.committee_sponsor ?? 0) && !Number(p?.committee_id ?? 0))
    .map(personFrom)
    .filter((p): p is MdPerson => !!p)
    .sort((a, b) => (a.chamber ?? "").localeCompare(b.chamber ?? "") || a.name.localeCompare(b.name));
}

/** The bills a legislator sponsored, as our ids, from getSponsoredList. Only sessions in `years` if given. */
export function parseSponsoredList(json: any, years?: number[]): string[] {
  const root = json?.sponsoredbills ?? json ?? {};
  const sessions: any[] = Array.isArray(root.sessions) ? root.sessions : Object.values(root.sessions ?? {});
  const yearOf = new Map<number, number>();
  for (const s of sessions) {
    const y = Number(s?.year_start ?? s?.year_end ?? String(s?.session_name ?? "").match(/\d{4}/)?.[0]);
    if (Number.isFinite(y)) yearOf.set(Number(s?.session_id), y);
  }
  const bills: any[] = Array.isArray(root.bills) ? root.bills : Object.values(root.bills ?? {});
  const out: string[] = [];
  for (const b of bills) {
    const year = yearOf.get(Number(b?.session_id));
    if (!year || (years && !years.includes(year))) continue;
    const id = marylandBillId(String(b?.number ?? ""), year);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

// ── Small helpers ─────────────────────────────────────────────────────

function isoDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function prettyDay(d: string): string {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(y, m - 1, dd, 12).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** A Maryland session ends in April (sine die). Bills from an earlier year that didn't pass are dead. */
export function marylandSessionOver(id: string, now = new Date()): boolean {
  const p = parseMarylandBillId(id);
  if (!p) return false;
  const y = now.getFullYear();
  return p.year < y || (p.year === y && now.getMonth() >= 4);
}
