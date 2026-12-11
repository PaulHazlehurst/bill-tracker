// SERVER-ONLY. Maryland legislators from LegiScan, kept in the shared cache
// (migration 0010): the session's roster for a week, each person's sponsored
// bills for a day. One LegiScan lookup each, shared by everyone.

import { cached } from "@/lib/sharedCache";
import { getSessionPeople, getSponsoredList, legiscanConfigured } from "@/lib/legiscan-api";
import { parseSessionPeople, parseSponsoredList, type MdPerson } from "@/lib/maryland";

type Db = any;

export async function currentMarylandSession(db: Db): Promise<{ sessionId: number; year: number } | null> {
  const { data, error } = await db.from("md_bills").select("session_id, session_year").order("session_year", { ascending: false }).limit(1);
  if (error || !data?.length || !data[0].session_id) return null;
  return { sessionId: Number(data[0].session_id), year: Number(data[0].session_year) };
}

export async function marylandRoster(db: Db): Promise<{ people: MdPerson[]; year: number } | null> {
  if (!legiscanConfigured()) return null;
  const session = await currentMarylandSession(db);
  if (!session) return null;
  const people = await cached(`md:people:${session.sessionId}`, 7 * 86_400_000, async () => parseSessionPeople(await getSessionPeople(session.sessionId)));
  return { people, year: session.year };
}

export async function marylandSponsored(peopleId: number, year: number): Promise<string[]> {
  return cached(`md:sponsored:${peopleId}:${year}`, 86_400_000, async () => parseSponsoredList(await getSponsoredList(peopleId), [year]));
}
