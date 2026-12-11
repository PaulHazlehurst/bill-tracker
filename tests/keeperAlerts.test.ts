import { describe, expect, it } from "vitest";
import { describeProblems, problemKey, hourlyMaxAgeHours } from "@/lib/keeperAlerts";

describe("telling the site keeper what went wrong", () => {
  it("says what failed and what was skipped, in plain words", () => {
    const p = describeProblems("notify", [
      { step: "Monday client reports", problem: "skipped", detail: "not enough time left; send them from each client's page" },
      { step: "Drug board alerts", problem: "failed", detail: "boom" },
    ], { sendFailures: 2 });
    expect(p).toEqual([
      "Monday client reports was skipped (not enough time left; send them from each client's page).",
      "Drug board alerts failed: boom",
      "2 alerts (email, text or push) couldn't be sent.",
    ]);
  });

  it("flags tracked bills left unchecked, and a burst of congress.gov failures", () => {
    expect(describeProblems("hourly", [], { trackedDeferred: 1, billsFailed: 5 })).toEqual([
      "1 tracked bill wasn't checked before time ran out. It goes first next run.",
      "congress.gov wouldn't return 5 bills. It may be having problems.",
    ]);
    expect(describeProblems("hourly", [], { billsFailed: 1 })).toEqual([]);
  });

  it("treats the same problem with different counts as the same alert", () => {
    expect(problemKey("poll", ["3 tracked bills weren't checked"])).toBe(problemKey("poll", ["7 tracked bills weren't checked"]));
    expect(problemKey("poll", ["a"])).not.toBe(problemKey("poll", ["b"]));
  });

  it("expects the hourly check the evening before on weekdays, Friday on Sunday and Monday", () => {
    expect(hourlyMaxAgeHours(new Date("2026-12-15T06:00:00Z"))).toBe(12); // Tue 1am ET
    expect(hourlyMaxAgeHours(new Date("2026-12-14T06:00:00Z"))).toBe(60); // Mon 1am ET
    expect(hourlyMaxAgeHours(new Date("2026-12-13T06:00:00Z"))).toBe(60); // Sun
  });
});
