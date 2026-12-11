import { describe, expect, it } from "vitest";
import { filterToChanged } from "@/lib/billPoll";
import { changeWindowStart } from "@/lib/jobLog";
import { splitFresh, EXTRA_SECTIONS } from "@/lib/billExtras";
import { isFresh } from "@/lib/sharedCache";
import { congressDateTime } from "@/lib/congress-api";

describe("hourly check: only bills congress.gov says changed", () => {
  const due = [
    { id: "hr-1-119", congress: 119, last_polled_at: "2026-12-11T14:00:00Z" },
    { id: "hr-2-119", congress: 119, last_polled_at: "2026-12-11T14:00:00Z" },
    { id: "s-5-119", congress: 119, last_polled_at: null },
    { id: "hr-9-118", congress: 118, last_polled_at: "2026-12-11T06:00:00Z" },
  ];

  it("looks up changed bills and never-checked ones, skips the rest", () => {
    const lists = new Map([[119, new Set(["hr-2-119"])], [118, new Set<string>()]]);
    const { keep, skipped } = filterToChanged(due, lists);
    expect(keep.map((b) => b.id)).toEqual(["hr-2-119", "s-5-119"]);
    expect(skipped).toBe(2);
  });

  it("checks everything for a Congress whose list failed or was cut short", () => {
    const lists = new Map<number, Set<string> | null>([[119, null], [118, new Set<string>()]]);
    expect(filterToChanged(due, lists).keep.map((b) => b.id)).toEqual(["hr-1-119", "hr-2-119", "s-5-119"]);
  });

  it("starts the window 20 minutes before the last clean run, or checks everything after a day", () => {
    const now = new Date("2026-12-11T16:00:00Z");
    expect(changeWindowStart(new Date("2026-12-11T15:00:00Z"), now)?.toISOString()).toBe("2026-12-11T14:40:00.000Z");
    expect(changeWindowStart(new Date("2026-12-10T10:00:00Z"), now)).toBeNull();
    expect(changeWindowStart(null, now)).toBeNull();
  });

  it("writes times the way congress.gov wants them", () => {
    expect(congressDateTime(new Date("2026-12-11T14:40:00.123Z"))).toBe("2026-12-11T14:40:00Z");
  });
});

describe("bill page extras in one request", () => {
  const now = new Date("2026-12-11T12:00:00Z").getTime();
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

  it("uses fresh saved copies and refreshes only stale ones", () => {
    const row: Record<string, any> = {};
    for (const s of EXTRA_SECTIONS) {
      row[s.column] = [];
      row[s.fetchedColumn] = hoursAgo(1);
    }
    row.news_fetched_at = undefined;
    row.news_items_fetched_at = hoursAgo(7); // news keeps 6 hours
    row.actions_cache = null; // never saved
    const { fresh, stale } = splitFresh(row, now);
    expect(stale.map((s) => s.path).sort()).toEqual(["actions", "news"]);
    expect(fresh.related).toEqual([]);
    expect(Object.keys(fresh)).toHaveLength(EXTRA_SECTIONS.length - 2);
  });

  it("refreshes everything for a bill never opened", () => {
    expect(splitFresh(null, now).stale).toHaveLength(EXTRA_SECTIONS.length);
  });
});

describe("shared cache", () => {
  it("knows when a saved copy is too old", () => {
    const t = new Date("2026-12-11T12:00:00Z");
    expect(isFresh(t, 60_000, t.getTime() + 30_000)).toBe(true);
    expect(isFresh(t, 60_000, t.getTime() + 90_000)).toBe(false);
  });
});
