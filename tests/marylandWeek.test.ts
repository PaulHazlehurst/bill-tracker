import { describe, expect, it } from "vitest";
import { buildWeek, marylandHearingEvents, parseHearingTime, easternOffset, weekHeadline } from "@/lib/weekAhead";
import { quietFlag } from "@/lib/insights";
import { buildClientReport } from "@/lib/clientReport";

const ctx = {
  tracked: new Set(["mdhb-12-2027"]),
  suggested: new Set<string>(),
  topics: ["rural hospitals"],
  clients: new Map([["mdsb-40-2027", ["Valley Regional"]]]),
};

const hearing = (date: string, time: string | null, description: string, type = "Hearing") => ({ date, time, description, type, location: "Room 241, House Office Building" });

const bills = [
  { id: "mdhb-12-2027", title: "Public Health - Telehealth Access", calendar: [hearing("2027-02-03", "13:00", "Health and Government Operations")], stateLink: "https://mgaleg.maryland.gov/mgawebsite/Legislation/Details/hb0012?ys=2027RS" },
  { id: "mdhb-90-2027", title: "Rural Hospitals - Grants", calendar: [hearing("2027-02-03", "1:00 PM", "Health and Government Operations")] },
  { id: "mdsb-40-2027", title: "Pharmacy Benefits Managers", calendar: [hearing("2027-02-04", null, "Finance"), hearing("2027-02-10", "10:00", "Finance", "Voting Session")] },
  { id: "mdhb-500-2027", title: "Fishing Licenses", calendar: [hearing("2027-02-05", "09:30", "Environment and Transportation")] },
];

describe("Maryland hearings in Week ahead", () => {
  it("reads LegiScan times in either form", () => {
    expect(parseHearingTime("13:00")).toEqual({ hh: 13, mm: 0 });
    expect(parseHearingTime("1:00 PM")).toEqual({ hh: 13, mm: 0 });
    expect(parseHearingTime("12:30 AM")).toEqual({ hh: 0, mm: 30 });
    expect(parseHearingTime("")).toBeNull();
    expect(parseHearingTime("00:00")).toBeNull();
    expect(parseHearingTime("upon adjournment")).toBeNull();
  });

  it("knows Eastern time's offset in winter and summer", () => {
    expect(easternOffset("2027-02-03")).toBe("-05:00");
    expect(easternOffset("2027-07-01")).toBe("-04:00");
  });

  it("groups one committee sitting into one event listing every bill", () => {
    const events = marylandHearingEvents(bills, ctx);
    const hgo = events.find((e) => e.day === "2027-02-03")!;
    expect(hgo.bills.map((b) => b.billId).sort()).toEqual(["mdhb-12-2027", "mdhb-90-2027"]);
    expect(hgo.time).toBe("1:00 PM");
    expect(hgo.startsAt).toBe("2027-02-03T13:00:00-05:00");
    expect(hgo.kind).toBe("Hearing");
    expect(hgo.title).toBe("Maryland hearing: Health and Government Operations");
    expect(hgo.url).toContain("mgaleg.maryland.gov");
    expect(hgo.relevance.map((r) => r.kind).sort()).toEqual(["topic", "tracked"]);
  });

  it("treats a voting session as the Maryland markup", () => {
    const v = marylandHearingEvents(bills, ctx).find((e) => e.day === "2027-02-10")!;
    expect(v.kind).toBe("Markup");
    expect(v.relevance).toEqual([{ kind: "client", billId: "mdsb-40-2027", client: "Valley Regional" }]);
  });

  it("puts them on the week next to congressional meetings and counts only yours", () => {
    const view = buildWeek("2027-02-01", [], [], ctx, "mine", bills);
    const all = view.days.flatMap((d) => d.events);
    expect(all.map((e) => e.day)).toEqual(["2027-02-03", "2027-02-04"]); // fishing licenses doesn't touch you
    expect(view.counts.meetings).toBe(2);
    expect(weekHeadline(view)).toMatch(/2 committee meetings/);
    const everything = buildWeek("2027-02-01", [], [], ctx, "all", bills);
    expect(everything.days.flatMap((d) => d.events)).toHaveLength(3);
  });
});

describe("quiet or over", () => {
  const now = new Date("2027-06-15T12:00:00Z");
  it("calls a Maryland bill that died at sine die 'Session ended', not quiet", () => {
    expect(quietFlag("mdhb-12-2027", "committee", "2027-02-03", now)).toEqual({ kind: "ended", label: "Session ended" });
  });
  it("doesn't flag a Maryland bill that became law", () => {
    expect(quietFlag("mdhb-12-2027", "enacted", "2027-04-10", now)).toBeNull();
  });
  it("still flags a federal bill with no action for months", () => {
    expect(quietFlag("hr-4120-120", "committee", "2027-01-20", now)).toMatchObject({ kind: "quiet" });
  });
  it("marks a bill from a past Congress as ended", () => {
    expect(quietFlag("hr-4120-119", "committee", "2026-03-01", now)).toEqual({ kind: "ended", label: "Congress ended" });
  });
});

describe("Maryland hearings in the client report", () => {
  it("lists the client's Maryland hearing under coming up", () => {
    const report = buildClientReport({
      clientName: "Valley Regional",
      firmName: "Pinnacle",
      weekOf: "2027-02-01",
      now: new Date("2027-02-01T14:00:00Z"),
      bills: [{ billId: "mdsb-40-2027", title: "Pharmacy Benefits Managers", stage: "committee", billType: "mdsb", position: "support", latestAction: null, latestActionDate: "2027-01-20" } as any],
      events: [],
      meetings: [],
      marylandBills: bills,
      floor: [],
      ask: null,
    });
    expect(report.upcoming.map((u) => `${u.day} ${u.kind}`)).toEqual(["2027-02-04 Hearing"]);
    expect(report.upcoming[0].citations).toEqual(["MD SB 40"]);
  });
});
