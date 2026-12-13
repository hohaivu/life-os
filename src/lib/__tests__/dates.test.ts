import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { dateColor, isPastCalendarDay, smartDate } from "@/lib/dates";

describe("smartDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Wednesday, Jun 10, 2026 (local time)
    vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty string for null, undefined, empty, or invalid inputs", () => {
    expect(smartDate(null)).toBe("");
    expect(smartDate(undefined)).toBe("");
    expect(smartDate("")).toBe("");
    expect(smartDate("not-a-date")).toBe("");
  });

  it("preserves Today, Tomorrow, Yesterday, weekday, and future outputs", () => {
    expect(smartDate(new Date(2026, 5, 10, 9, 0, 0))).toBe("Today");
    expect(smartDate(new Date(2026, 5, 11, 9, 0, 0))).toBe("Tomorrow");
    expect(smartDate(new Date(2026, 5, 9, 9, 0, 0))).toBe("Yesterday");
    expect(smartDate(new Date(2026, 5, 12, 9, 0, 0))).toBe("Friday");
    expect(smartDate(new Date(2026, 5, 8, 9, 0, 0))).toBe("Monday");
    expect(smartDate(new Date(2026, 5, 20, 9, 0, 0))).toBe("In 10 days");
    expect(smartDate(new Date(2026, 7, 1, 9, 0, 0))).toBe("Aug 1");
  });

  it("formats past dates outside the current week as MMM d and never emits 'ago'", () => {
    expect(smartDate(new Date(2026, 5, 1, 9, 0, 0))).toBe("Jun 1");
    expect(smartDate(new Date(2026, 3, 15, 9, 0, 0))).toBe("Apr 15");

    // Sunday Jun 14 -> 2 days ago (Friday Jun 12) is outside current Sunday-Saturday week
    vi.setSystemTime(new Date(2026, 5, 14, 12, 0, 0));
    expect(smartDate(new Date(2026, 5, 12, 9, 0, 0))).toBe("Jun 12");

    for (let offset = 1; offset <= 40; offset++) {
      const past = new Date(2026, 5, 14 - offset, 9, 0, 0);
      const formatted = smartDate(past);
      expect(formatted.length).toBeGreaterThan(0);
      expect(formatted).not.toMatch(/ago/i);
    }
  });
});

describe("dateColor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty string for null, undefined, empty, or invalid inputs", () => {
    expect(dateColor(null)).toBe("");
    expect(dateColor(undefined)).toBe("");
    expect(dateColor("")).toBe("");
    expect(dateColor("invalid-date")).toBe("");
  });

  it("uses neutral foreground for today and muted foreground for past and future dates", () => {
    expect(dateColor(new Date(2026, 5, 10, 9, 0, 0))).toBe("text-foreground font-medium");
    expect(dateColor(new Date(2026, 5, 9, 9, 0, 0))).toBe("text-muted-foreground");
    expect(dateColor(new Date(2026, 5, 5, 9, 0, 0))).toBe("text-muted-foreground");
    expect(dateColor(new Date(2026, 3, 15, 9, 0, 0))).toBe("text-muted-foreground");
    expect(dateColor(new Date(2026, 5, 11, 9, 0, 0))).toBe("text-muted-foreground");
    expect(dateColor(new Date(2026, 5, 12, 9, 0, 0))).toBe("text-muted-foreground");
    expect(dateColor(new Date(2026, 5, 20, 9, 0, 0))).toBe("text-muted-foreground");
  });

  it("never returns rose, red, amber, or orange classes across date offsets", () => {
    for (let offset = -40; offset <= 40; offset++) {
      const target = new Date(2026, 5, 10 + offset, 9, 0, 0);
      expect(dateColor(target)).not.toMatch(/rose|red|amber|orange/i);
    }
  });
});

describe("isPastCalendarDay", () => {
  it("returns true only for dates strictly before today's local calendar day", () => {
    const now = new Date(2026, 5, 10, 12, 0, 0);
    expect(isPastCalendarDay(null, now)).toBe(false);
    expect(isPastCalendarDay("invalid-date", now)).toBe(false);
    expect(isPastCalendarDay(new Date(2026, 5, 9, 23, 59, 0), now)).toBe(true);
    expect(isPastCalendarDay(new Date(2026, 5, 10, 0, 0, 0), now)).toBe(false);
    expect(isPastCalendarDay(new Date(2026, 5, 11, 9, 0, 0), now)).toBe(false);
  });
});
