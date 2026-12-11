"use client";

export const dynamic = "force-dynamic";

import Link from "next/link";
import { useEffect, useState, use } from "react";
import { ArrowLeft, FileText, Scale, Star, User } from "lucide-react";
import Spinner from "@/components/Spinner";
import { POSITION_LABELS } from "@/components/BillList";
import type { MdPerson } from "@/lib/maryland";

type MdBill = { id: string; citation: string; title: string; lastAction: string | null; lastActionDate: string | null; tracked: boolean; position: string | null };
type Alignment = { aligned: number; atOdds: number; watching: number; label: string };

const PARTY_NAMES: Record<string, string> = { D: "Democrat", R: "Republican", I: "Independent" };
const PARTY_COLORS: Record<string, string> = { D: "var(--party-dem)", R: "var(--party-rep)", I: "var(--party-ind)" };
const ALIGN_COLORS: Record<string, string> = {
  "Aligned with you": "var(--pos-support)",
  "At odds with you": "var(--pos-oppose)",
  "Mixed record": "var(--amber)",
  "No overlap yet": "var(--text-soft)",
};

// One Maryland delegate or senator: the bills they sponsored this session,
// and how those line up with your team's positions.
export default function MarylandLegislatorPage(props: { params: Promise<{ peopleId: string }> }) {
  const { peopleId } = use(props.params);
  const [person, setPerson] = useState<MdPerson | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [bills, setBills] = useState<MdBill[]>([]);
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/md-legislators/${peopleId}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) setError(data.error === "not found" ? "We couldn't find that Maryland legislator in the current session." : data.error);
        else {
          setPerson(data.person);
          setYear(data.year);
          setBills(data.bills ?? []);
          setAlignment(data.alignment ?? null);
        }
        setLoading(false);
      })
      .catch(() => {
        setError("Couldn't load this legislator.");
        setLoading(false);
      });
  }, [peopleId]);

  if (loading) return <div className="page"><Spinner label="Loading profile…" large /></div>;
  if (error || !person) {
    return (
      <div className="page">
        <p className="error-text">{error ?? "We couldn't find that Maryland legislator."}</p>
        <Link href="/legislators/maryland" className="btn btn-secondary"><ArrowLeft size={14} /> Back to the General Assembly</Link>
      </div>
    );
  }

  const tracked = bills.filter((b) => b.tracked);
  const other = bills.filter((b) => !b.tracked);
  const title = person.chamber === "Senate" ? "Senator" : "Delegate";

  return (
    <div className="page">
      <Link href="/legislators/maryland" className="backlink"><ArrowLeft size={15} /> Maryland General Assembly</Link>

      <div className="legislator-profile-header">
        <div className="legislator-profile-photo"><div className="legislator-photo-placeholder-lg"><User size={40} /></div></div>
        <div className="legislator-profile-info">
          <h1 className="page-title">{person.name}</h1>
          <div className="legislator-profile-meta">
            {person.party && (
              <span className="legislator-party-badge-lg" style={{ background: PARTY_COLORS[person.party] ?? "var(--text-soft)", color: "#fff" }}>{PARTY_NAMES[person.party] ?? person.party}</span>
            )}
            <span>{title}{person.district ? `, District ${person.district}` : ""}</span>
            <span>{person.chamber === "Senate" ? "Maryland Senate" : "Maryland House of Delegates"}</span>
          </div>
        </div>
      </div>

      {alignment && (alignment.aligned > 0 || alignment.atOdds > 0 || alignment.watching > 0) && (
        <div className="legislator-alignment" style={{ borderColor: ALIGN_COLORS[alignment.label] ?? "var(--border)" }}>
          <div className="legislator-alignment-verdict">
            <Scale size={16} style={{ color: ALIGN_COLORS[alignment.label] ?? "var(--text-soft)" }} />
            <div>
              <div className="legislator-alignment-label" style={{ color: ALIGN_COLORS[alignment.label] ?? "var(--text)" }}>{alignment.label}</div>
              <div className="muted" style={{ fontSize: "0.72rem" }}>Based on your team&apos;s positions on bills they sponsored</div>
            </div>
          </div>
          <div className="legislator-alignment-tally">
            <span className="legislator-align-chip" style={{ color: "var(--pos-support)" }}>{alignment.aligned} support</span>
            <span className="legislator-align-chip" style={{ color: "var(--pos-oppose)" }}>{alignment.atOdds} oppose</span>
            <span className="legislator-align-chip muted">{alignment.watching} watching</span>
          </div>
        </div>
      )}

      <h2 className="legislator-section-label">Sponsored in {year ?? "this session"} ({bills.length})</h2>
      {tracked.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <h3 className="legislator-section-label"><Star size={13} style={{ color: "var(--blue)" }} /> In your portfolio</h3>
          {tracked.map((b) => (
            <Link key={b.id} href={`/bill/${b.id}`} className="legislator-bill-row legislator-bill-tracked">
              <FileText size={14} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="legislator-bill-title"><span className="cite">{b.citation}</span> {b.title}</div>
                {b.lastAction && <div className="muted" style={{ fontSize: "0.75rem" }}>{b.lastAction}</div>}
              </div>
              <span className={`pos-tag pos-${b.position ?? "none"}`}>{POSITION_LABELS[b.position ?? "none"]}</span>
            </Link>
          ))}
        </div>
      )}
      {other.map((b) => (
        <Link key={b.id} href={`/bill/${b.id}`} className="legislator-bill-row">
          <FileText size={14} className="muted" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="legislator-bill-title"><span className="cite">{b.citation}</span> {b.title}</div>
            {b.lastAction && <div className="muted" style={{ fontSize: "0.75rem" }}>{b.lastAction}</div>}
          </div>
        </Link>
      ))}
      {bills.length === 0 && <p className="muted" style={{ padding: 20 }}>No bills sponsored this session yet.</p>}
      <p className="muted source-note">Source: LegiScan (CC BY 4.0).</p>
    </div>
  );
}
