import { describe, expect, it } from "vitest";
import {
  isMarylandBillId, parseMarylandBillId, parseMarylandNumber, marylandBillId, marylandStage, marylandChanges,
  marylandHistory, upcomingHearings, marylandDocuments, marylandSponsors, pendingCommittee, parseMasterList,
  marylandBillRow, searchWords, scoreMatch, marylandSessionOver, legiscanUrl,
} from "@/lib/maryland";
import { citationFor, publicBillUrl } from "@/lib/billMeta";
import { routeStations, originChamberFor } from "@/lib/billStage";
import { momentumFor } from "@/lib/insights";
import { smsBodies } from "@/lib/billAlerts";

// Shaped like LegiScan's getBill record (keys as returned by the API).
const before = {
  bill_id: 1900001,
  change_hash: "aaa",
  bill_number: "HB123",
  title: "Rural Health Care - Telehealth Services - Reimbursement",
  description: "Requiring certain insurers to reimburse telehealth services in rural areas.",
  state_link: "https://mgaleg.maryland.gov/mgawebsite/Legislation/Details/hb0123?ys=2027RS",
  status: 1,
  status_date: "2027-01-20",
  progress: [{ date: "2027-01-20", event: 1 }, { date: "2027-01-20", event: 9 }],
  committee: { committee_id: 9, chamber: "H", chamber_id: 1, name: "Health and Government Operations" },
  referrals: [{ date: "2027-01-20", committee_id: 9, chamber: "H", chamber_id: 1, name: "Health and Government Operations" }],
  history: [
    { date: "2027-01-20", action: "First Reading Health and Government Operations", chamber: "H", chamber_id: 1, importance: 1 },
  ],
  sponsors: [
    { name: "Delegate Smith", role: "Rep", party: "D", district: "HD-001A", sponsor_type_id: 1, sponsor_order: 1, committee_sponsor: 0 },
    { name: "Delegate Jones", role: "Rep", party: "R", district: "HD-002B", sponsor_type_id: 2, sponsor_order: 2, committee_sponsor: 0 },
  ],
  texts: [{ doc_id: 11, date: "2027-01-20", type: "Introduced", state_link: "https://mgaleg.maryland.gov/2027RS/bills/hb/hb0123F.pdf" }],
  supplements: [],
  amendments: [],
  calendar: [],
};

const after = {
  ...before,
  change_hash: "bbb",
  status: 2,
  status_date: "2027-03-10",
  progress: [...before.progress, { date: "2027-03-01", event: 10 }, { date: "2027-03-10", event: 2 }],
  history: [
    ...before.history,
    { date: "2027-03-01", action: "Favorable with Amendments Report by Health and Government Operations", chamber: "H", chamber_id: 1, importance: 1 },
    { date: "2027-03-10", action: "Third Reading Passed (135-3)", chamber: "H", chamber_id: 1, importance: 1 },
  ],
  calendar: [{ type_id: 1, type: "Hearing", date: "2027-02-12", time: "1:00 PM", location: "Room 241, House Office Building", description: "Health and Government Operations" }],
  texts: [...before.texts, { doc_id: 12, date: "2027-03-08", type: "Third Reader", state_link: "https://mgaleg.maryland.gov/2027RS/bills/hb/hb0123T.pdf" }],
  supplements: [{ supplement_id: 5, date: "2027-01-25", type: "Fiscal Note", state_link: "https://mgaleg.maryland.gov/2027RS/fnotes/bil_0003/hb0123.pdf" }],
};

describe("Maryland bill ids", () => {
  it("builds, recognises and reads them", () => {
    expect(marylandBillId("HB123", 2027)).toBe("mdhb-123-2027");
    expect(marylandBillId("SB 0045", 2027)).toBe("mdsb-45-2027");
    expect(marylandBillId("S.J. 3", 2027)).toBe("mdsj-3-2027");
    expect(marylandBillId("XB1", 2027)).toBeNull();
    expect(isMarylandBillId("mdhb-123-2027")).toBe(true);
    expect(isMarylandBillId("hr-123-119")).toBe(false);
    expect(parseMarylandBillId("mdsb-45-2027")).toEqual({ type: "sb", number: 45, year: 2027 });
    expect(parseMarylandNumber("hb 0012")).toEqual({ type: "hb", number: 12 });
    expect(parseMarylandNumber("telehealth")).toBeNull();
  });

  it("labels and links them", () => {
    expect(citationFor("mdhb-123-2027")).toBe("MD HB 123");
    expect(citationFor("mdsb", 45)).toBe("MD SB 45");
    expect(citationFor("hr-1-119")).toBe("H.R. 1");
    expect(publicBillUrl("mdhb-123-2027")).toBe("https://legiscan.com/MD/bill/HB123/2027");
    expect(legiscanUrl("mdsb-45-2027")).toBe("https://legiscan.com/MD/bill/SB45/2027");
    expect(publicBillUrl("hr-1-119")).toContain("congress.gov/bill/119th-congress/house-bill/1");
  });
});

describe("Maryland stages", () => {
  it("reads LegiScan status and progress", () => {
    expect(marylandStage({ status: 1, progress: [{ event: 1 }] }, "hb")).toBe("introduced");
    expect(marylandStage(before, "hb")).toBe("committee");
    expect(marylandStage({ status: 1, progress: [{ event: 9 }, { event: 10 }] }, "hb")).toBe("reported");
    expect(marylandStage(after, "hb")).toBe("passed_house");
    expect(marylandStage({ status: 2 }, "sb")).toBe("passed_senate");
    expect(marylandStage({ status: 3 }, "hb")).toBe("passed_both");
    expect(marylandStage({ status: 4 }, "hb")).toBe("enacted");
    expect(marylandStage({ status: 3, progress: [{ event: 8 }] }, "hb")).toBe("enacted");
    expect(marylandStage({ status: 5 }, "hb")).toBe("vetoed");
    expect(marylandStage({ status: 5, progress: [{ event: 7 }] }, "hb")).toBe("enacted");
    expect(marylandStage({ status: 1, progress: [{ event: 11 }] }, "hb")).toBe("failed");
    expect(marylandStage({ status: 3 }, "hj")).toBe("agreed");
    expect(marylandStage({ status: 2 }, "hr")).toBe("agreed");
  });

  it("draws the route to the Governor, from the right chamber", () => {
    expect(originChamberFor("mdsb")).toBe("Senate");
    expect(originChamberFor("mdhb")).toBe("House");
    expect(routeStations("passed_senate", "mdsb").map((s) => s.label)).toEqual(["Introduced", "Committee", "Senate", "House", "Governor", "Law"]);
    expect(routeStations("introduced", "mdhj").map((s) => s.label)).toEqual(["Introduced", "Committee", "House", "Senate", "Agreed to"]);
    expect(routeStations("passed_house", "hr").map((s) => s.label)).toContain("President");
  });
});

describe("reading a Maryland bill record", () => {
  it("gives history newest first, hearings, documents, sponsors and committee", () => {
    const h = marylandHistory(after);
    expect(h[0]).toEqual({ date: "2027-03-10", action: "Third Reading Passed (135-3)", chamber: "House", major: true });
    expect(h).toHaveLength(3);
    expect(upcomingHearings(after, new Date("2027-02-01T12:00:00Z"))).toHaveLength(1);
    expect(upcomingHearings(after, new Date("2027-02-13T12:00:00Z"))).toHaveLength(0);
    const docs = marylandDocuments(after);
    expect(docs[0].label).toBe("Third Reader");
    expect(docs.map((d) => d.url)).toContain("https://mgaleg.maryland.gov/2027RS/fnotes/bil_0003/hb0123.pdf");
    expect(marylandSponsors(after)[0]).toMatchObject({ name: "Delegate Smith", primary: true });
    expect(pendingCommittee(after)).toBe("House Health and Government Operations");
  });

  it("copes with missing pieces", () => {
    expect(marylandHistory(null)).toEqual([]);
    expect(marylandDocuments({})).toEqual([]);
    expect(pendingCommittee({ committee: [] })).toBeNull();
    expect(marylandStage(undefined)).toBe("introduced");
  });

  it("makes the bills row", () => {
    const row = marylandBillRow("mdhb-123-2027", after, new Date("2027-03-11T12:00:00Z"));
    expect(row).toMatchObject({
      id: "mdhb-123-2027", congress: 2027, bill_type: "mdhb", bill_number: 123,
      status_stage: "passed_house", latest_action: "Third Reading Passed (135-3)", latest_action_date: "2027-03-10",
      congress_url: before.state_link, related_bills: [],
    });
  });
});

describe("what changed", () => {
  const now = new Date("2027-02-01T12:00:00Z");

  it("is nothing the first time a bill is seen", () => {
    expect(marylandChanges("mdhb-123-2027", null, after, now)).toEqual([]);
  });

  it("finds new actions, the move, a hearing, new text and the fiscal note", () => {
    const ev = marylandChanges("mdhb-123-2027", before, after, now);
    const types = ev.map((e) => e.event_type);
    expect(types.filter((t) => t === "status_change")).toHaveLength(1);
    expect(types.filter((t) => t === "new_action")).toHaveLength(1);
    expect(types).toContain("hearing_scheduled");
    expect(types).toContain("text_published");
    expect(types).toContain("fiscal_note");
    const move = ev.find((e) => e.event_type === "status_change")!;
    expect(move.summary).toBe("Passed House: House: Third Reading Passed (135-3)");
    expect(move.action_date).toBe("2027-03-10");
    const hearing = ev.find((e) => e.event_type === "hearing_scheduled")!;
    expect(hearing.summary).toContain("1:00 PM");
    expect(hearing.summary).toContain("Room 241");
  });

  it("doesn't announce a hearing that has already happened", () => {
    const ev = marylandChanges("mdhb-123-2027", before, after, new Date("2027-03-11T12:00:00Z"));
    expect(ev.some((e) => e.event_type === "hearing_scheduled")).toBe(false);
  });

  it("reports nothing when nothing changed", () => {
    expect(marylandChanges("mdhb-123-2027", after, { ...after }, now)).toEqual([]);
  });
});

describe("the session list", () => {
  const json = {
    status: "OK",
    masterlist: {
      session: { session_id: 2200, session_name: "2027 Regular Session", year_start: 2027, year_end: 2027, special: 0, sine_die: 0 },
      "0": { bill_id: 1900001, number: "HB123", change_hash: "bbb", url: "https://legiscan.com/MD/bill/HB123/2027", status_date: "2027-03-10", status: 2, last_action_date: "2027-03-10", last_action: "Third Reading Passed (135-3)", title: "Rural Health Care - Telehealth", description: "Requiring telehealth reimbursement in rural areas." },
      "1": { bill_id: 1900002, number: "SB45", change_hash: "ccc", url: "", status_date: "0000-00-00", status: 1, last_action_date: "0000-00-00", last_action: "", title: "Hospitals - Critical Access", description: "" },
      "2": { bill_id: 1900003, number: "XX9", change_hash: "ddd", title: "Not a bill type we know" },
    },
  };

  it("reads every bill and skips what it can't place", () => {
    const ml = parseMasterList(json)!;
    expect(ml.session).toMatchObject({ id: 2200, year: 2027, special: false });
    expect(ml.bills.map((b) => b.bill_id)).toEqual(["mdhb-123-2027", "mdsb-45-2027"]);
    expect(ml.bills[0]).toMatchObject({ bill_number: "HB 123", change_hash: "bbb", last_action_date: "2027-03-10" });
    expect(ml.bills[1].last_action_date).toBeNull();
    expect(parseMasterList({ status: "ERROR" })).toBeNull();
  });

  it("matches searches on every word, titles first", () => {
    const words = searchWords("Rural telehealth bill");
    expect(words).toEqual(["rural", "telehealth"]);
    expect(scoreMatch({ title: "Rural Health Care - Telehealth", description: null }, words)).toBe(4);
    expect(scoreMatch({ title: "Telehealth", description: "rural areas" }, words)).toBe(3);
    expect(scoreMatch({ title: "Hospitals", description: "rural" }, words)).toBe(0);
  });
});

describe("Maryland bills and the session calendar", () => {
  it("counts a bill that didn't pass as stopped once its session is over", () => {
    expect(marylandSessionOver("mdhb-123-2027", new Date("2027-03-01T12:00:00"))).toBe(false);
    expect(marylandSessionOver("mdhb-123-2027", new Date("2027-06-01T12:00:00"))).toBe(true);
    expect(momentumFor("committee", "2027-03-01", "mdhb-123-2027", new Date("2027-06-01T12:00:00"))).toBe("stopped");
    expect(momentumFor("passed_both", "2027-04-07", "mdhb-123-2027", new Date("2027-05-01T12:00:00"))).not.toBe("stopped");
    expect(momentumFor("committee", "2027-02-25", "mdhb-123-2027", new Date("2027-03-01T12:00:00"))).toBe("moving");
  });
});

describe("text alerts", () => {
  it("sends one text per person, only to people who asked for texts", () => {
    const events = new Map([
      ["mdhb-123-2027", [{ id: "1", bill_id: "mdhb-123-2027", event_type: "hearing_scheduled", summary: "Hearing scheduled Fri, Feb 12 at 1:00 PM" }]],
      ["hr-1-119", [{ id: "2", bill_id: "hr-1-119", event_type: "new_action", summary: "Referred" }, { id: "3", bill_id: "hr-1-119", event_type: "status_change", summary: "Passed House" }]],
    ]);
    const texts = smsBodies(
      [
        { bill_id: "mdhb-123-2027", user_id: "a", notify_sms: true },
        { bill_id: "hr-1-119", user_id: "a", notify_sms: true },
        { bill_id: "hr-1-119", user_id: "b", notify_sms: false },
      ],
      events,
    );
    expect(Array.from(texts.keys())).toEqual(["a"]);
    expect(texts.get("a")).toContain("2 bills moved");
    expect(texts.get("a")).toContain("MD HB 123: Hearing scheduled");
    expect(texts.get("a")).toContain("H.R. 1: Passed House");
    expect(texts.get("a")!.endsWith("Reply STOP to stop.")).toBe(true);
  });
});
