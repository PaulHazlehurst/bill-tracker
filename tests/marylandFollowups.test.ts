import { describe, expect, it } from "vitest";
import { marylandTopicMatches, parseSessionPeople, parseSponsoredList, marylandSponsors } from "@/lib/maryland";
import { remindersFor, reminderText, nextBusinessDay, type TestimonyDeadline } from "@/lib/testimony";

describe("Maryland bill suggestions", () => {
  const rows = [
    { bill_id: "mdhb-12-2027", title: "Rural Hospitals - Telehealth Grants", description: "Establishing a grant program", last_action_date: "2027-01-20" },
    { bill_id: "mdsb-3-2027", title: "Public Health - Grants", description: "for rural hospitals and clinics", last_action_date: "2027-01-22" },
    { bill_id: "mdhb-99-2027", title: "Fishing Licenses", description: "", last_action_date: "2027-01-23" },
  ];
  it("needs every word, with at least one in the title, best first", () => {
    const m = marylandTopicMatches(rows, "rural hospitals");
    expect(m.map((x) => x.row.bill_id)).toEqual(["mdhb-12-2027"]);
    expect(m[0].reason).toBe("Maryland bill · title mentions rural, hospitals");
  });
  it("finds nothing for empty or filler topics", () => {
    expect(marylandTopicMatches(rows, "the act")).toEqual([]);
  });
});

describe("Maryland legislators from LegiScan", () => {
  it("reads the session roster and drops committees", () => {
    const people = parseSessionPeople({
      sessionpeople: {
        people: [
          { people_id: 22, name: "Jane Doe", party: "D", role: "Sen", district: "SD-012" },
          { people_id: 11, name: "John Roe", party: "R", role: "Rep", district: "HD-01A" },
          { people_id: 99, name: "Health and Government Operations", role: "", committee_sponsor: 1, committee_id: 5 },
        ],
      },
    });
    expect(people).toEqual([
      { peopleId: 11, name: "John Roe", party: "R", chamber: "House", district: "1A" },
      { peopleId: 22, name: "Jane Doe", party: "D", chamber: "Senate", district: "12" },
    ]);
  });
  it("turns a sponsored list into our bill ids for this session only", () => {
    const ids = parseSponsoredList({
      sponsoredbills: {
        sessions: [{ session_id: 2100, year_start: 2027 }, { session_id: 2000, year_start: 2026 }],
        bills: [{ session_id: 2100, number: "HB12" }, { session_id: 2100, number: "SB 3" }, { session_id: 2000, number: "HB7" }],
      },
    }, [2027]);
    expect(ids).toEqual(["mdhb-12-2027", "mdsb-3-2027"]);
  });
  it("keeps each sponsor's LegiScan id so the name can link to them", () => {
    expect(marylandSponsors({ sponsors: [{ name: "Jane Doe", people_id: 22, sponsor_type_id: 1 }] })[0].peopleId).toBe(22);
  });
});

describe("testimony reminders", () => {
  const d = (id: string, due: string, extra: Partial<TestimonyDeadline> = {}): TestimonyDeadline => ({ id, organization_id: "o", user_id: null, bill_id: "mdhb-12-2027", kind: "written", hearing_date: null, due_date: due, due_time: null, note: null, created_by: null, done_at: null, ...extra });

  it("skips weekends to find the next business day", () => {
    expect(nextBusinessDay("2027-02-05")).toBe("2027-02-08"); // Fri -> Mon
    expect(nextBusinessDay("2027-02-03")).toBe("2027-02-04");
  });

  it("reminds the business day before and the morning of, never for done ones", () => {
    const list = [d("a", "2027-02-05"), d("b", "2027-02-08"), d("c", "2027-02-09"), d("e", "2027-02-05", { done_at: "x" })];
    const r = remindersFor(list, "2027-02-05"); // a Friday
    expect(r.map((x) => `${x.deadline.id}:${x.when}`)).toEqual(["a:today", "b:soon"]);
    expect(r[1].dedupe).toBe("testimony:b:soon");
  });

  it("says what's due and when in plain words", () => {
    const r = remindersFor([d("b", "2027-02-08", { kind: "sign_up", due_time: "3:00 PM" })], "2027-02-05")[0];
    expect(reminderText(r, "Telehealth Grants").title).toBe("MD HB 12: witness sign-up closes Monday at 3:00 PM");
  });
});
