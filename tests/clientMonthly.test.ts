import { describe, expect, it } from "vitest";
import { buildMonthlyReport, monthlyEmail, monthlyHeadline, monthRange, shiftMonth } from "@/lib/clientMonthly";

const bills = [
  { billId: "hr-4120-120", title: "Rural Hospital Act", stage: "committee", billType: "hr", position: "support", note: null, latestAction: null, latestActionDate: null },
  { billId: "mdhb-12-2027", title: "Telehealth Grants", stage: "passed_house", billType: "mdhb", position: "oppose", note: null, latestAction: null, latestActionDate: null },
];

describe("the monthly 'What we did for you' report", () => {
  it("knows a month's first and last day, and moves between months", () => {
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthRange("2027-13")).toBeNull();
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });

  it("lists the month's work, counts it, and what the client's bills did", () => {
    const r = buildMonthlyReport({
      clientName: "Valley Regional",
      firmName: "Pinnacle Strategies",
      month: "2027-02",
      activities: [
        { id: "1", occurred_on: "2027-02-10", kind: "testimony", summary: "Testified before HGO", bill_id: "mdhb-12-2027" },
        { id: "2", occurred_on: "2027-02-03", kind: "meeting", summary: "Met Sen. Lee's staff", bill_id: null },
        { id: "3", occurred_on: "2027-02-20", kind: "meeting", summary: "Met the hospital board", bill_id: null },
        { id: "4", occurred_on: "2027-01-31", kind: "call", summary: "Last month", bill_id: null },
      ],
      bills,
      events: [
        { billId: "mdhb-12-2027", type: "status_change", summary: "Passed the House", date: "2027-02-15" },
        { billId: "hr-4120-120", type: "new_action", summary: "Hearing held", date: "2027-01-28" },
        { billId: "s-9-120", type: "status_change", summary: "Not the client's", date: "2027-02-11" },
      ],
    });
    expect(r.monthLabel).toBe("February 2027");
    expect(r.activities.map((a) => a.summary)).toEqual(["Met Sen. Lee's staff", "Testified before HGO", "Met the hospital board"]);
    expect(r.activities[1].citation).toBe("MD HB 12");
    expect(r.totals).toEqual([{ kind: "meeting", label: "Meetings", count: 2 }, { kind: "testimony", label: "Testimony", count: 1 }]);
    expect(r.moved.map((m) => m.billId)).toEqual(["mdhb-12-2027"]);
    expect(r.portfolio.map((p) => p.positionLabel)).toEqual(["Support", "Oppose"]);
    expect(monthlyHeadline(r)).toBe("In February 2027, Pinnacle Strategies logged 2 meetings and 1 testimony on your behalf, and 1 of your bills moved.");

    const email = monthlyEmail(r, { replyName: "paul@example.com" });
    expect(email.subject).toBe("What we did for you in February 2027: Pinnacle Strategies for Valley Regional");
    expect(email.text).toContain("Testified before HGO");
    expect(email.html).toContain("Met Sen. Lee's staff");
  });

  it("says so plainly when nothing was logged", () => {
    const r = buildMonthlyReport({ clientName: "A", firmName: "B", month: "2027-03", activities: [], bills, events: [] });
    expect(monthlyHeadline(r)).toBe("Nothing was logged for March 2027 yet.");
  });
});
