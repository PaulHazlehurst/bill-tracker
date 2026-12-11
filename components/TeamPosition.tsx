"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useSession } from "@/components/SessionProvider";
import { useUI } from "@/components/UIProvider";
import { displayName } from "@/lib/team";
import { formatDate } from "@/lib/billMeta";
import { POSITION_LABELS } from "@/components/BillList";

/**
 * The firm's position on a bill, who set it and when, with a menu to change
 * it. On a team there's one position per bill for everyone (migration 0011);
 * not on a team, it's your own position on a bill you track.
 */
export default function TeamPosition({ billId, tracked }: { billId: string; tracked: boolean }) {
  const supabase = createClient();
  const { userId, profile, fullName, email } = useSession();
  const { toast } = useUI();
  const onTeam = !!profile?.organization_id;
  const [position, setPosition] = useState<string>("none");
  const [setBy, setSetBy] = useState<string | null>(null);
  const [setAt, setSetAt] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [ownerId, setOwnerId] = useState<string>("");
  const [ownersReady, setOwnersReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!userId) return;
      let found = false;
      if (onTeam) {
        const { data, error } = await supabase.from("team_positions").select("position, set_by, set_at").eq("bill_id", billId).maybeSingle();
        if (!error && data) {
          found = true;
          let who: string | null = null;
          if (data.set_by) {
            const { data: p } = await supabase.from("profiles").select("full_name, email").eq("id", data.set_by).maybeSingle();
            who = p ? displayName(p) : null;
          }
          if (!cancelled) {
            setPosition(data.position);
            setSetBy(who);
            setSetAt(data.set_at);
          }
        }
      }
      if (onTeam) {
        // Who handles this bill (migration 0013), and the teammates to pick from.
        const [{ data: members }, { data: owner, error: ownerError }] = await Promise.all([
          supabase.from("profiles").select("id, full_name, email").eq("organization_id", profile!.organization_id),
          supabase.from("bill_owners").select("owner_id").eq("bill_id", billId).maybeSingle(),
        ]);
        if (!cancelled) {
          setTeam(((members as any[]) ?? []).map((m) => ({ id: m.id, name: displayName(m) })).sort((a, b) => a.name.localeCompare(b.name)));
          setOwnerId(owner?.owner_id ?? "");
          setOwnersReady(!ownerError);
        }
      }
      if (!found) {
        const { data } = await supabase.from("tracked_bills").select("position").eq("bill_id", billId).eq("user_id", userId).maybeSingle();
        if (!cancelled) setPosition(data?.position ?? "none");
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billId, userId, onTeam]);

  if (!ready || (!onTeam && !tracked)) return null;

  async function change(next: string) {
    const before = { position, setBy, setAt };
    setPosition(next);
    const res = await fetch("/api/bills/set-position", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billId, position: next }),
    }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => ({})) : null;
    if (!body) {
      setPosition(before.position);
      toast("Couldn't save that position. Try again.", "error");
      return;
    }
    if (body.team) {
      setSetBy(fullName || email || "you");
      setSetAt(body.setAt ?? new Date().toISOString());
      toast(`The team's position is now ${POSITION_LABELS[next] ?? next}.`, "success");
    }
  }

  async function changeOwner(next: string) {
    const before = ownerId;
    setOwnerId(next);
    const res = await fetch("/api/bills/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billId, ownerId: next || null }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = res ? await res.json().catch(() => ({})) : {};
      setOwnerId(before);
      toast(body.error ?? "Couldn't save that. Try again.", "error");
      return;
    }
    const who = team.find((t) => t.id === next)?.name;
    toast(next ? (next === userId ? "You're handling this bill." : `${who ?? "They"} will handle this bill and has been notified.`) : "Nobody is handling this bill now.", "success");
  }

  return (
    <div className="team-position">
      <label htmlFor={`tp-${billId}`} className="team-position-label">{onTeam ? "Team position" : "Your position"}</label>
      <select id={`tp-${billId}`} className={`pos-select pos-${position}`} value={position} onChange={(e) => change(e.target.value)}>
        <option value="none">No position</option>
        <option value="support">Support</option>
        <option value="oppose">Oppose</option>
        <option value="watching">Watching</option>
      </select>
      {onTeam && setAt && (
        <span className="team-position-who">
          Set{setBy ? ` by ${setBy}` : ""} on {formatDate(setAt.slice(0, 10))}
        </span>
      )}
      {onTeam && !setAt && <span className="team-position-who">One position for the whole team. Anyone can set it.</span>}
      {onTeam && ownersReady && team.length > 1 && (
        <>
          <label htmlFor={`owner-${billId}`} className="team-position-label team-owner-label">Handled by</label>
          <select id={`owner-${billId}`} className="select" value={ownerId} onChange={(e) => changeOwner(e.target.value)}>
            <option value="">Nobody yet</option>
            {team.map((t) => <option key={t.id} value={t.id}>{t.id === userId ? `${t.name} (you)` : t.name}</option>)}
          </select>
        </>
      )}
    </div>
  );
}
