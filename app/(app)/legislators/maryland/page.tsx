"use client";

export const dynamic = "force-dynamic";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Search, User } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import LegislatureSwitch from "@/components/LegislatureSwitch";
import type { MdPerson } from "@/lib/maryland";

const PARTY_NAMES: Record<string, string> = { D: "Democrat", R: "Republican", I: "Independent" };

// Every member of the Maryland General Assembly in the current session,
// from LegiScan. Filtering is on the loaded list, so it's instant.
export default function MarylandLegislatorsPage() {
  const [people, setPeople] = useState<MdPerson[] | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [chamber, setChamber] = useState<"all" | "Senate" | "House">("all");

  useEffect(() => {
    fetch("/api/md-legislators")
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) setError(data.error ?? "Couldn't load the Maryland General Assembly.");
        setPeople(data.people ?? []);
        setYear(data.year ?? null);
      })
      .catch(() => {
        setError("Couldn't load the Maryland General Assembly.");
        setPeople([]);
      });
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/^district\s+/, "");
    return (people ?? []).filter((p) => {
      if (chamber !== "all" && p.chamber !== chamber) return false;
      if (!needle) return true;
      return p.name.toLowerCase().includes(needle) || (p.district ?? "").toLowerCase() === needle;
    });
  }, [people, q, chamber]);

  return (
    <div className="page page-wide">
      <PageHeader
        title="Maryland General Assembly"
        description={`Every delegate and senator${year ? ` in the ${year} session` : ""}. Open anyone to see the bills they sponsored and how those line up with your team's positions.`}
      />
      <LegislatureSwitch current="maryland" />

      <div className="toolbar">
        <label className="search-field">
          <Search size={15} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or district number" aria-label="Search Maryland legislators" />
        </label>
        <div className="seg" role="group" aria-label="Chamber">
          {(["all", "Senate", "House"] as const).map((c) => (
            <button key={c} className={chamber === c ? "is-on" : ""} onClick={() => setChamber(c)}>{c === "all" ? "Both chambers" : c === "House" ? "House of Delegates" : "Senate"}</button>
          ))}
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}

      {people === null ? (
        <div className="member-grid">{Array.from({ length: 12 }, (_, i) => <div key={i} className="skel" style={{ height: 76 }} />)}</div>
      ) : shown.length === 0 ? (
        !error && <div className="nomatch"><p>No legislators match{q ? ` “${q}”` : ""}.</p></div>
      ) : (
        <>
          <p className="result-count">{shown.length} legislator{shown.length === 1 ? "" : "s"}</p>
          <div className="member-grid">
            {shown.map((p) => (
              <Link key={p.peopleId} href={`/legislator/md/${p.peopleId}`} className="member-card">
                <span className="member-photo member-photo-empty"><User size={20} /></span>
                <span className="member-card-text">
                  <span className="member-card-name">{p.name}</span>
                  <span className="member-card-meta">
                    {p.party && <span className={`party-tag party-${p.party}`} title={PARTY_NAMES[p.party] ?? p.party}>{p.party}</span>}
                    {p.chamber === "Senate" ? "Senator" : "Delegate"}{p.district ? `, District ${p.district}` : ""}
                  </span>
                </span>
              </Link>
            ))}
          </div>
          <p className="muted source-note">Source: LegiScan (CC BY 4.0).</p>
        </>
      )}
    </div>
  );
}
