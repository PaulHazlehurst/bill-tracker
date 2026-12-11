"use client";

// The bill page for a Maryland General Assembly bill (ids like
// mdhb-1234-2027). Same shape as the federal page - track, alerts, the route
// line, latest action, recorded changes, clients, contacts and team notes -
// with Maryland's own parts: hearings, sponsors, the committee it's in, and
// bill text, fiscal and policy notes and amendments from the legislature.
// Everything comes from the bill's LegiScan record saved in `bills`, so the
// page makes no outside calls of its own.

import TeamPosition from "@/components/TeamPosition";
import TestimonyDeadlines from "@/components/TestimonyDeadlines";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useUI } from "@/components/UIProvider";
import { formatDate, timeAgo, citationFor, daysSince, EVENT_TYPE_LABELS } from "@/lib/billMeta";
import { STAGE_LABELS } from "@/lib/billStage";
import { marylandDocuments, marylandHearings, marylandHistory, marylandSponsors, pendingCommittee, legiscanUrl } from "@/lib/maryland";
import { recordView } from "@/lib/recentlyViewed";
import { fetchEvents, eventDate, type BillEventRow } from "@/lib/events";
import { useTicker } from "@/lib/useTicker";
import RouteLine, { StagePill } from "@/components/ui/RouteLine";
import MemberPositions from "@/components/MemberPositions";
import BillWorkspace from "@/components/BillWorkspace";
import BillClients from "@/components/BillClients";
import { ArrowLeft, ExternalLink, Printer, Share2, Check, Plus, RefreshCw, Mail, MessageSquare, ChevronDown, Landmark, CalendarDays } from "lucide-react";

type Bill = {
  id: string;
  congress: number;
  bill_type: string;
  bill_number: number;
  title: string;
  status_stage: string;
  latest_action: string | null;
  latest_action_date: string | null;
  congress_url: string | null;
  raw_snapshot: any | null;
  last_polled_at: string | null;
};

type TabId = "overview" | "history" | "documents" | "people" | "workspace";
const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "history", label: "Full history" },
  { id: "documents", label: "Text & notes" },
  { id: "people", label: "People" },
  { id: "workspace", label: "Team notes" },
];

const SOURCE_NOTE = "From the Maryland General Assembly, via LegiScan (CC BY 4.0).";

export default function MarylandBillView({ billId }: { billId: string }) {
  const supabase = createClient();
  const router = useRouter();
  const { toast, confirm } = useUI();
  useTicker();

  const [bill, setBill] = useState<Bill | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<BillEventRow[]>([]);
  const [trackedRowId, setTrackedRowId] = useState<string | null>(null);
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [notifySms, setNotifySms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [tab, setTab] = useState<TabId>("overview");
  const [trackMenu, setTrackMenu] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "major">("all");
  const triedEnsure = useRef(false);
  const triedFreshen = useRef(false);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (wanted && TABS.some((t) => t.id === wanted)) setTab(wanted as TabId);
  }, []);

  async function load(opts: { quiet?: boolean } = {}) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      router.push("/login");
      return;
    }
    const [{ data: billData, error: billError }, { data: trackedData }] = await Promise.all([
      supabase
        .from("bills")
        .select("id, congress, bill_type, bill_number, title, status_stage, latest_action, latest_action_date, congress_url, raw_snapshot, last_polled_at")
        .eq("id", billId)
        .maybeSingle(),
      supabase.from("tracked_bills").select("id, notify_email, notify_sms").eq("bill_id", billId).eq("user_id", user.id).maybeSingle(),
    ]);

    if (!billData) {
      // Opened from search: fetch it from LegiScan once, then load again.
      if (!triedEnsure.current) {
        triedEnsure.current = true;
        const res = await fetch("/api/bills/ensure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ billId }) }).catch(() => null);
        if (res?.ok) return load(opts);
        const body = res ? await res.json().catch(() => ({})) : {};
        setError(body.error ?? "We couldn't find that bill.");
      } else {
        setError(billError?.message ?? "We couldn't find that bill.");
      }
      setLoading(false);
      return;
    }

    setBill(billData as Bill);
    recordView(billId, billData.title);
    if (trackedData) {
      setTrackedRowId(trackedData.id);
      setNotifyEmail(trackedData.notify_email);
      setNotifySms(trackedData.notify_sms);
    } else setTrackedRowId(null);
    setLoading(false);

    const { rows } = await fetchEvents(supabase, { billIds: [billId], limit: 60 });
    setEvents(rows);

    // Tracked bills are kept current by the hourly check. A bill nobody
    // tracks is freshened when opened, if it's more than an hour old (free
    // when nothing has changed).
    const stale = !billData.last_polled_at || Date.now() - new Date(billData.last_polled_at).getTime() > 3_600_000;
    if (!opts.quiet && !trackedData && stale && !triedFreshen.current) {
      triedFreshen.current = true;
      const res = await fetch("/api/bills/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ billId }) }).catch(() => null);
      if (res?.ok) load({ quiet: true });
    }
  }

  useEffect(() => {
    triedEnsure.current = false;
    triedFreshen.current = false;
    setLoading(true);
    setError(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billId]);

  const trackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!trackMenu) return;
    const close = (e: MouseEvent) => trackRef.current && !trackRef.current.contains(e.target as Node) && setTrackMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [trackMenu]);

  const raw = bill?.raw_snapshot ?? null;
  const history = useMemo(() => marylandHistory(raw), [raw]);
  const hearings = useMemo(() => marylandHearings(raw), [raw]);
  const documents = useMemo(() => marylandDocuments(raw), [raw]);
  const sponsors = useMemo(() => marylandSponsors(raw), [raw]);

  async function handleTrack() {
    if (!bill) return;
    setBusy(true);
    setTrackedRowId("pending");
    const res = await fetch("/api/bills/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ congress: bill.congress, billType: bill.bill_type, billNumber: bill.bill_number }),
    }).catch(() => null);
    if (res?.ok) {
      toast(`Tracking ${citationFor(billId)}`, "success");
      await load({ quiet: true });
    } else {
      setTrackedRowId(null);
      const body = res ? await res.json().catch(() => ({})) : {};
      toast(body.error ?? "Couldn't track that bill.", "error");
    }
    setBusy(false);
  }

  async function handleUntrack() {
    if (!trackedRowId || !bill) return;
    setTrackMenu(false);
    if (!(await confirm(`Stop tracking ${citationFor(billId)}?`, { confirmLabel: "Stop tracking", danger: true }))) return;
    const rowId = trackedRowId;
    setTrackedRowId(null);
    setBusy(true);
    const res = await fetch(`/api/bills/track?trackedBillId=${encodeURIComponent(rowId)}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (res?.ok) toast("Stopped tracking", "info");
    else {
      setTrackedRowId(rowId);
      toast("Couldn't stop tracking. Try again.", "error");
    }
  }

  async function toggleNotify(field: "email" | "sms", value: boolean) {
    const nextEmail = field === "email" ? value : notifyEmail;
    const nextSms = field === "sms" ? value : notifySms;
    setNotifyEmail(nextEmail);
    setNotifySms(nextSms);
    const res = await fetch("/api/bills/toggle-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billId, notifyEmail: nextEmail, notifySms: nextSms }),
    });
    if (!res.ok) toast("Couldn't update alerts.", "error");
  }

  async function checkNow() {
    setChecking(true);
    try {
      const res = await fetch("/api/bills/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ billId }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) toast(body.error ?? "Couldn't reach LegiScan.", "error");
      else if (body.skipped) toast(`Already checked ${timeAgo(body.lastPolledAt)}. Nothing newer yet.`, "info");
      else {
        toast(body.events > 0 ? `Found ${body.events} new change${body.events === 1 ? "" : "s"}` : "Up to date. No changes since the last check.", body.events > 0 ? "success" : "info");
        load({ quiet: true });
      }
    } finally {
      setChecking(false);
    }
  }

  function copyShare() {
    navigator.clipboard.writeText(`${window.location.origin}/bill/${billId}`).then(() => {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    });
  }

  if (loading) {
    return (
      <div className="page">
        <div className="skel skel-line" style={{ width: 140 }} />
        <div className="skel skel-title" style={{ height: 76 }} />
        <div className="skel skel-block" />
      </div>
    );
  }

  if (error || !bill) {
    return (
      <div className="page">
        <Link href="/dashboard" className="backlink"><ArrowLeft size={15} /> My bills</Link>
        <div className="empty">
          <div className="empty-icon"><Landmark size={20} /></div>
          <p className="empty-title">We couldn't open {citationFor(billId)}</p>
          <p className="empty-body">{error} Check the bill number, or search for it instead.</p>
          <div className="empty-action"><button className="btn btn-primary" onClick={() => window.dispatchEvent(new CustomEvent("bt:find-bill", { detail: { scope: "md" } }))}>Search Maryland bills</button></div>
        </div>
      </div>
    );
  }

  const quiet = daysSince(bill.latest_action_date);
  const today = new Date().toLocaleDateString("en-CA");
  const upcoming = hearings.filter((h) => h.date >= today);
  const past = hearings.filter((h) => h.date < today);
  const committee = pendingCommittee(raw);
  const primary = sponsors.filter((s) => s.primary);
  const officialUrl = (raw?.state_link as string | undefined) || bill.congress_url || legiscanUrl(billId);
  const historyRows = historyFilter === "major" ? history.filter((h) => h.major) : history;
  const sessionLabel = raw?.session?.session_name || raw?.session?.session_title || `${bill.congress} Regular Session`;

  return (
    <div className="page bill-page settle">
      <style>{`@media print { [data-billpanel] { display: block !important; } }`}</style>
      <Link href="/dashboard" className="backlink no-print"><ArrowLeft size={15} /> My bills</Link>

      <header className="bill-hero">
        <div className="bill-hero-meta">
          <span className="cite cite-lg">{citationFor(billId)}</span>
          <StagePill stage={bill.status_stage} />
          <span className="meta-item">Maryland General Assembly, {sessionLabel}</span>
          {committee && <span className="meta-item">In {committee}</span>}
        </div>
        <h1 className="bill-title">{bill.title}</h1>
        {raw?.description && raw.description !== bill.title && <p className="card-sub">{raw.description}</p>}
        {primary.length > 0 && (
          <p className="bill-sponsor">
            Sponsored by{" "}
            {primary.map((s, i) => (
              <span key={s.name}>
                {i > 0 && ", "}
                <strong>{s.peopleId && !s.committee ? <Link href={`/legislator/md/${s.peopleId}`}>{s.name}</Link> : s.name}</strong>
              </span>
            ))}
            {sponsors.length > primary.length && <> with {sponsors.length - primary.length} cosponsor{sponsors.length - primary.length === 1 ? "" : "s"}</>}
          </p>
        )}

        <TeamPosition billId={billId} tracked={!!trackedRowId} />

        <div className="bill-actions no-print">
          {trackedRowId ? (
            <div className="split" ref={trackRef}>
              <button className="btn btn-tracking" onClick={() => setTrackMenu((o) => !o)} aria-expanded={trackMenu}>
                <Check size={16} strokeWidth={2.5} /> Tracking <ChevronDown size={15} />
              </button>
              {trackMenu && (
                <div className="menu" role="menu">
                  <label className="menu-item menu-toggle"><Mail size={15} /> Email alerts <input type="checkbox" className="switch" checked={notifyEmail} onChange={(e) => toggleNotify("email", e.target.checked)} /></label>
                  <label className="menu-item menu-toggle"><MessageSquare size={15} /> Text alerts <input type="checkbox" className="switch" checked={notifySms} onChange={(e) => toggleNotify("sms", e.target.checked)} /></label>
                  <div className="menu-sep" />
                  <button className="menu-item menu-danger" onClick={handleUntrack} disabled={busy}>Stop tracking</button>
                </div>
              )}
            </div>
          ) : (
            <button className="btn btn-primary" onClick={handleTrack} disabled={busy}><Plus size={16} strokeWidth={2.4} /> {busy ? "Tracking…" : "Track this bill"}</button>
          )}
          <button className="btn btn-secondary" onClick={checkNow} disabled={checking} title="Re-check this bill now">
            <RefreshCw size={15} className={checking ? "spin" : ""} /> {checking ? "Checking…" : "Check now"}
          </button>
          <button className="btn btn-ghost" onClick={copyShare}><Share2 size={15} /> {shareCopied ? "Link copied" : "Copy link"}</button>
          <button className="btn btn-ghost" onClick={() => window.print()}><Printer size={15} /> Print brief</button>
          {officialUrl && <a className="btn btn-ghost" href={officialUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Official page</a>}
        </div>
      </header>

      <section className="journey" aria-label="Where this bill is in the process">
        <RouteLine stage={bill.status_stage} billType={bill.bill_type} size="lg" animate />
        <div className="journey-foot">
          <span>{STAGE_LABELS[bill.status_stage] ?? bill.status_stage}</span>
          {bill.last_polled_at && <span className="muted">Checked {timeAgo(bill.last_polled_at)}</span>}
        </div>
      </section>

      {upcoming.length > 0 && (
        <section className="latest">
          <div className="latest-head">
            <h2 className="latest-label"><CalendarDays size={15} aria-hidden="true" /> {upcoming.length === 1 ? "Upcoming hearing" : `${upcoming.length} upcoming hearings`}</h2>
          </div>
          {upcoming.slice(0, 3).map((h, i) => (
            <p key={i} className="latest-text">
              <strong>{formatDate(h.date)}{h.time ? `, ${h.time}` : ""}</strong>
              {h.location ? ` · ${h.location}` : ""}
              {h.description ? ` · ${h.description}` : ""}
            </p>
          ))}
          <p className="card-sub">Witness sign-up and written testimony deadlines are set by each committee. Check the official page for the committee's rules.</p>
        </section>
      )}

      {bill.latest_action && (
        <section className="latest">
          <div className="latest-head">
            <h2 className="latest-label">Latest action</h2>
            {bill.latest_action_date && <time className="latest-date">{formatDate(bill.latest_action_date)}{quiet !== null && <span> ({quiet === 0 ? "today" : `${quiet} day${quiet === 1 ? "" : "s"} ago`})</span>}</time>}
          </div>
          <p className="latest-text">{bill.latest_action}</p>
        </section>
      )}

      <div className="tabs no-print" role="tablist" aria-label="Bill sections">
        {TABS.map((t) => {
          const count = t.id === "history" ? history.length : t.id === "documents" ? documents.length : t.id === "people" ? sponsors.length : 0;
          return (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab${tab === t.id ? " is-active" : ""}`} onClick={() => setTab(t.id)}>
              {t.label}{count > 0 && <span className="tab-count">{count}</span>}
            </button>
          );
        })}
      </div>

      {/* ── Overview ── */}
      <div data-billpanel hidden={tab !== "overview"} className="panel-stack">
        <section className="card">
          <h2 className="card-title">Hearings</h2>
          {hearings.length === 0 ? (
            <p className="muted">No hearing scheduled yet. When a committee schedules one, it appears here and everyone tracking the bill gets an alert.</p>
          ) : (
            <ul className="hearings">
              {[...upcoming, ...[...past].reverse()].map((h, i) => (
                <li key={i} className="hearing">
                  <div className="hearing-top">
                    <span className="hearing-committee">{h.type || "Hearing"}{h.date < today ? " (held)" : ""}</span>
                    <time>{formatDate(h.date)}{h.time ? `, ${h.time}` : ""}</time>
                  </div>
                  {h.description && <p className="hearing-title">{h.description}</p>}
                  {h.location && <p className="muted">{h.location}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <TestimonyDeadlines billId={billId} hearings={upcoming.map((h) => ({ date: h.date, description: h.description }))} />

        <section className="card">
          <h2 className="card-title">Changes we've recorded</h2>
          <p className="card-sub">Everything the hourly check has picked up since this bill was first tracked.</p>
          {events.length === 0 ? (
            <p className="muted">Nothing yet. Changes appear here within the hour on weekdays.</p>
          ) : (
            <ul className="mini-timeline">
              {events.slice(0, 12).map((e) => (
                <li key={e.id} className={`mt-item mt-${e.event_type}`}>
                  <time>{formatDate(eventDate(e))}</time>
                  <div>
                    <span className="mt-type">{EVENT_TYPE_LABELS[e.event_type] ?? "Update"}</span>
                    <p>{e.summary}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="card-sub">{SOURCE_NOTE}</p>
      </div>

      {/* ── Full history ── */}
      <div data-billpanel hidden={tab !== "history"} className="panel-stack">
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Every action on this bill</h2>
              <p className="card-sub">{SOURCE_NOTE}</p>
            </div>
            <div className="seg" role="group" aria-label="Show">
              <button className={historyFilter === "all" ? "is-on" : ""} onClick={() => setHistoryFilter("all")}>All</button>
              <button className={historyFilter === "major" ? "is-on" : ""} onClick={() => setHistoryFilter("major")}>Major steps</button>
            </div>
          </div>
          {historyRows.length === 0 ? (
            <p className="muted">No actions recorded yet.</p>
          ) : (
            <ol className="history">
              {historyRows.map((h, i) => (
                <li key={i} className="history-item">
                  <time>{formatDate(h.date)}</time>
                  <div className="history-body">
                    {h.chamber && <span className="history-chamber">{h.chamber}</span>}
                    <p>{h.action}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {/* ── Text & notes ── */}
      <div data-billpanel hidden={tab !== "documents"} className="panel-stack">
        <section className="card">
          <h2 className="card-title">Bill text, fiscal and policy notes, amendments</h2>
          <p className="card-sub">Links open the legislature's own copies where available.</p>
          {documents.length === 0 ? (
            <p className="muted">Nothing published yet. First-reader text usually appears within a day or two of introduction.</p>
          ) : (
            <ul className="doc-list">
              {documents.map((d, i) => (
                <li key={i}>
                  <span className="doc-name">{d.label}</span>
                  {d.date && <span className="doc-date">{formatDate(d.date)}</span>}
                  {d.url && <span className="doc-links"><a href={d.url} target="_blank" rel="noreferrer">Open</a></span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* ── People ── */}
      <div data-billpanel hidden={tab !== "people"} className="panel-stack">
        <section className="card">
          <h2 className="card-title">Sponsors</h2>
          {sponsors.length === 0 ? (
            <p className="muted">No sponsors listed.</p>
          ) : (
            <ul className="related">
              {sponsors.map((s, i) => (
                <li key={i}>
                  <span className="cite">{s.primary ? "Sponsor" : "Cosponsor"}</span>
                  <span><strong>{s.peopleId && !s.committee ? <Link href={`/legislator/md/${s.peopleId}`}>{s.name}</Link> : s.name}</strong>{[s.role, s.party, s.district].filter(Boolean).length > 0 && <span className="muted"> · {[s.role, s.party, s.district].filter(Boolean).join(", ")}</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <BillClients billId={billId} />
        <MemberPositions billId={billId} />
      </div>

      {/* ── Team notes ── */}
      <div data-billpanel hidden={tab !== "workspace"} className="panel-stack">
        <BillWorkspace billId={billId} />
      </div>
    </div>
  );
}
