"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { useUI } from "@/components/UIProvider";
import { formatDate } from "@/lib/billMeta";
import { TESTIMONY_KIND_LABELS, type TestimonyKind } from "@/lib/testimony";

type Row = { id: string; kind: TestimonyKind; hearing_date: string | null; due_date: string; due_time: string | null; note: string | null; done_at: string | null };

/**
 * Witness sign-up and written testimony deadlines for one bill (migration
 * 0012). LegiScan doesn't publish them, so the team adds them here; everyone
 * tracking the bill is reminded the business day before and the morning of.
 * `hearings` offers one-click starting points.
 */
export default function TestimonyDeadlines({ billId, hearings }: { billId: string; hearings: { date: string; description: string }[] }) {
  const { toast } = useUI();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ready, setReady] = useState(true);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<TestimonyKind>("written");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [hearingDate, setHearingDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/testimony?billId=${encodeURIComponent(billId)}`)
      .then((r) => r.json())
      .then((b) => {
        setRows(b.deadlines ?? []);
        setReady(b.ready !== false);
      })
      .catch(() => setRows([]));
  }, [billId]);

  function startFrom(h?: { date: string; description: string }) {
    setOpen(true);
    setHearingDate(h?.date ?? "");
    // Most committees want written testimony a day or two before; the team fills in the real date.
    setDueDate(h?.date ?? "");
    setNote(h?.description ? `${h.description} hearing` : "");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dueDate) return;
    setSaving(true);
    const res = await fetch("/api/testimony", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billId, kind, dueDate, dueTime: dueTime.trim() || null, hearingDate: hearingDate || null, note: note.trim() || null }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res?.ok) {
      toast(body.error ?? "Couldn't save that deadline.", "error");
      return;
    }
    setRows((prev) => [...(prev ?? []), body.deadline].sort((a, b) => a.due_date.localeCompare(b.due_date)));
    setOpen(false);
    setDueDate("");
    setDueTime("");
    setNote("");
    setHearingDate("");
    toast("Deadline added. Everyone tracking this bill will be reminded.", "success");
  }

  async function toggleDone(row: Row) {
    const done = !row.done_at;
    setRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? { ...r, done_at: done ? new Date().toISOString() : null } : r)));
    const res = await fetch("/api/testimony", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id, done }) }).catch(() => null);
    if (!res?.ok) {
      setRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? row : r)));
      toast("Couldn't save that. Try again.", "error");
    }
  }

  async function remove(row: Row) {
    setRows((prev) => (prev ?? []).filter((r) => r.id !== row.id));
    const res = await fetch(`/api/testimony?id=${row.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setRows((prev) => [...(prev ?? []), row].sort((a, b) => a.due_date.localeCompare(b.due_date)));
      toast("Couldn't remove that deadline.", "error");
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Testimony deadlines</h2>
          <p className="card-sub">Witness sign-up and written testimony dates aren&apos;t in LegiScan&apos;s data. Add them from the committee&apos;s notice and everyone tracking this bill is reminded the business day before and the morning of.</p>
        </div>
        {ready && !open && (
          <button className="btn btn-secondary btn-sm" onClick={() => startFrom()}><Plus size={14} /> Add deadline</button>
        )}
      </div>

      {!ready && <p className="muted">Needs database update 0012 before deadlines can be saved.</p>}

      {ready && !open && hearings.length > 0 && (rows ?? []).length === 0 && (
        <div className="td-starts">
          {hearings.slice(0, 3).map((h) => (
            <button key={`${h.date}-${h.description}`} className="chip" onClick={() => startFrom(h)}>
              <CalendarClock size={13} /> Deadline for the {formatDate(h.date)} hearing
            </button>
          ))}
        </div>
      )}

      {open && (
        <form className="td-form" onSubmit={save}>
          <label>
            <span>What&apos;s due</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as TestimonyKind)}>
              {(Object.keys(TESTIMONY_KIND_LABELS) as TestimonyKind[]).map((k) => <option key={k} value={k}>{TESTIMONY_KIND_LABELS[k]}</option>)}
            </select>
          </label>
          <label>
            <span>Due date</span>
            <input type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
          </label>
          <label>
            <span>Time (optional)</span>
            <input className="input" value={dueTime} onChange={(e) => setDueTime(e.target.value)} placeholder="3:00 PM" maxLength={40} />
          </label>
          <label className="td-note">
            <span>Note (optional)</span>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Who's testifying, where to submit" maxLength={500} />
          </label>
          <div className="td-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !dueDate}>{saving ? "Saving…" : "Save deadline"}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}

      {rows && rows.length > 0 && (
        <ul className="td-list">
          {rows.map((r) => (
            <li key={r.id} className={r.done_at ? "is-done" : ""}>
              <label className="td-check">
                <input type="checkbox" checked={!!r.done_at} onChange={() => toggleDone(r)} aria-label={`Mark ${TESTIMONY_KIND_LABELS[r.kind]} on ${r.due_date} done`} />
              </label>
              <div className="td-body">
                <span className="td-what">{TESTIMONY_KIND_LABELS[r.kind]}: <strong>{formatDate(r.due_date)}{r.due_time ? `, ${r.due_time}` : ""}</strong></span>
                {(r.note || r.hearing_date) && <span className="muted">{[r.hearing_date ? `Hearing ${formatDate(r.hearing_date)}` : null, r.note].filter(Boolean).join(" · ")}</span>}
              </div>
              <button className="icon-btn" onClick={() => remove(r)} aria-label="Remove deadline" title="Remove"><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
