"use client";

export const dynamic = "force-dynamic";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Mail, Printer, Send } from "lucide-react";
import { useUI } from "@/components/UIProvider";
import Spinner from "@/components/Spinner";
import { formatDate } from "@/lib/billMeta";
import { monthlyHeadline, monthRange, shiftMonth, type MonthlyReport } from "@/lib/clientMonthly";

// The monthly "What we did for you" report for one client: the work the
// team logged, what their bills did, and where you stand. Print it, save it
// as a PDF, or email it to the client's report list.
export default function ClientMonthPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const search = useSearchParams();
  const router = useRouter();
  const { toast, confirm } = useUI();
  const thisMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).slice(0, 7);
  const asked = search.get("m") ?? "";
  const month = monthRange(asked) ? asked : thisMonth;
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setReport(null);
    fetch(`/api/clients/${id}/monthly?month=${month}`)
      .then((r) => r.json())
      .then((b) => (b.error ? setError(b.error) : setReport(b.report)))
      .catch(() => setError("Couldn't load the report."));
  }, [id, month]);

  async function send(test: boolean) {
    if (!test && !(await confirm(`Email the ${report?.monthLabel} report to ${report?.clientName}'s report list?`, { confirmLabel: "Send it" }))) return;
    setSending(true);
    const res = await fetch(`/api/clients/${id}/monthly`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, test }) }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSending(false);
    if (!res?.ok) toast(body.error ?? "Couldn't send it.", "error");
    else toast(test ? "Test sent to you." : `Sent to ${body.sentTo.length} ${body.sentTo.length === 1 ? "person" : "people"}.`, "success");
  }

  const go = (m: string) => router.push(`/clients/${id}/month?m=${m}`);

  return (
    <div className="page cm-page">
      <div className="no-print cm-bar">
        <Link href={`/clients/${id}`} className="backlink"><ArrowLeft size={15} /> Client</Link>
        <div className="cm-nav">
          <button className="icon-btn" onClick={() => go(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
          <span>{report?.monthLabel ?? month}</span>
          <button className="icon-btn" onClick={() => go(shiftMonth(month, 1))} aria-label="Next month" disabled={month >= thisMonth}><ChevronRight size={16} /></button>
        </div>
        <div className="cm-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => window.print()} disabled={!report}><Printer size={14} /> Print or save as PDF</button>
          <button className="btn btn-ghost btn-sm" onClick={() => send(true)} disabled={!report || sending}><Mail size={14} /> Send me a test</button>
          <button className="btn btn-primary btn-sm" onClick={() => send(false)} disabled={!report || sending}><Send size={14} /> Email to client</button>
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}
      {!report && !error && <Spinner label="Building the report…" large />}

      {report && (
        <article className="cm-report">
          <p className="cm-eyebrow">{report.firmName} · {report.clientName}</p>
          <h1 className="page-title">What we did for you in {report.monthLabel}</h1>
          <p className="cm-headline">{monthlyHeadline(report)}</p>

          {report.totals.length > 0 && (
            <ul className="cm-totals">
              {report.totals.map((t) => <li key={t.kind}><strong>{t.count}</strong> {t.label.toLowerCase()}</li>)}
            </ul>
          )}

          <h2 className="cm-h2">Our work</h2>
          {report.activities.length === 0 ? (
            <p className="muted">Nothing logged this month. Add work from the client&apos;s page under &ldquo;What we did for them.&rdquo;</p>
          ) : (
            <ul className="cm-list">
              {report.activities.map((a, i) => (
                <li key={i}><time>{formatDate(a.date)}</time> <strong>{a.label}{a.citation ? ` (${a.citation})` : ""}:</strong> {a.summary}</li>
              ))}
            </ul>
          )}

          <h2 className="cm-h2">What your bills did</h2>
          {report.moved.length === 0 ? (
            <p className="muted">None of their bills moved this month.</p>
          ) : (
            report.moved.map((m) => (
              <div key={m.billId} className="cm-bill">
                <p><strong>{m.citation}</strong> {m.title} <span className="muted">({m.stageLabel})</span></p>
                <ul className="cm-list">{m.lines.map((l, i) => <li key={i}><time>{formatDate(l.date)}</time> {l.text}</li>)}</ul>
              </div>
            ))
          )}

          <h2 className="cm-h2">Where we stand</h2>
          <ul className="cm-list">
            {report.portfolio.map((p) => <li key={p.billId}><strong>{p.citation}: {p.positionLabel}.</strong> {p.title} <span className="muted">({p.stageLabel})</span></li>)}
          </ul>
        </article>
      )}
    </div>
  );
}
