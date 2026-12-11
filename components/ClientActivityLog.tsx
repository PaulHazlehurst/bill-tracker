"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FileBarChart, Plus, Trash2 } from "lucide-react";
import { useUI } from "@/components/UIProvider";
import { citationFor, formatDate } from "@/lib/billMeta";
import { ACTIVITY_KINDS, ACTIVITY_LABELS, type ActivityKind } from "@/lib/clientMonthly";

type Row = { id: string; occurred_on: string; kind: ActivityKind; summary: string; bill_id: string | null };

function todayEastern() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

/**
 * What the team did for a client: meetings, calls, testimony, comments filed.
 * Team-only; it feeds the monthly "What we did for you" report (migration 0013).
 */
export default function ClientActivityLog({ clientId, bills }: { clientId: string; bills: { billId: string; title: string }[] }) {
  const { toast } = useUI();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ready, setReady] = useState(true);
  const [date, setDate] = useState(todayEastern());
  const [kind, setKind] = useState<ActivityKind>("meeting");
  const [summary, setSummary] = useState("");
  const [billId, setBillId] = useState("");
  const [saving, setSaving] = useState(false);
  const month = todayEastern().slice(0, 7);

  useEffect(() => {
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    fetch(`/api/clients/${clientId}/activities?since=${since}`)
      .then((r) => r.json())
      .then((b) => {
        setRows(b.activities ?? []);
        setReady(b.ready !== false);
      })
      .catch(() => setRows([]));
  }, [clientId]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!summary.trim()) return;
    setSaving(true);
    const res = await fetch(`/api/clients/${clientId}/activities`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ occurredOn: date, kind, summary, billId: billId || null }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res?.ok) {
      toast(body.error ?? "Couldn't save that.", "error");
      return;
    }
    setRows((prev) => [body.activity, ...(prev ?? [])].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on)));
    setSummary("");
    setBillId("");
  }

  async function remove(row: Row) {
    setRows((prev) => (prev ?? []).filter((r) => r.id !== row.id));
    const res = await fetch(`/api/clients/${clientId}/activities?activityId=${row.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setRows((prev) => [...(prev ?? []), row].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on)));
      toast("Couldn't remove that.", "error");
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">What we did for them</h2>
          <p className="card-sub">Meetings, calls, testimony and comments filed. Team-only until you send the monthly report.</p>
        </div>
        <Link className="btn btn-secondary btn-sm" href={`/clients/${clientId}/month?m=${month}`}><FileBarChart size={14} /> Monthly report</Link>
      </div>

      {!ready ? (
        <p className="muted">Needs database update 0013 before work can be logged.</p>
      ) : (
        <form className="ca-form" onSubmit={add}>
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" required />
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)} aria-label="Type">
            {ACTIVITY_KINDS.map((k) => <option key={k} value={k}>{ACTIVITY_LABELS[k].one}</option>)}
          </select>
          {bills.length > 0 && (
            <select className="select" value={billId} onChange={(e) => setBillId(e.target.value)} aria-label="Bill (optional)">
              <option value="">No particular bill</option>
              {bills.map((b) => <option key={b.billId} value={b.billId}>{citationFor(b.billId)}: {b.title.slice(0, 60)}</option>)}
            </select>
          )}
          <input className="input ca-summary" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What happened, e.g. Met Sen. Lee's health staffer about the rural add-on" maxLength={1000} aria-label="What happened" />
          <button className="btn btn-primary btn-sm" disabled={saving || !summary.trim()}><Plus size={14} /> {saving ? "Saving…" : "Log it"}</button>
        </form>
      )}

      {rows && rows.length > 0 && (
        <ul className="ca-list">
          {rows.slice(0, 15).map((r) => (
            <li key={r.id}>
              <time>{formatDate(r.occurred_on)}</time>
              <span className="ca-kind">{ACTIVITY_LABELS[r.kind]?.one ?? r.kind}</span>
              <span className="ca-text">{r.bill_id && <span className="cite">{citationFor(r.bill_id)}</span>} {r.summary}</span>
              <button className="icon-btn" onClick={() => remove(r)} aria-label="Remove" title="Remove"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length === 0 && ready && <p className="muted">Nothing logged in the last 90 days.</p>}
    </section>
  );
}
