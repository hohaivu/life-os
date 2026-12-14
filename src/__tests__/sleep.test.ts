import { describe, expect, it } from "vite-plus/test";
import { getSleepPhase } from "@/lib/sleep";

const HCM = "Asia/Ho_Chi_Minh";
// HCM is UTC+7 with no DST, so local HH:mm maps to a fixed UTC instant.
const atHcm = (hhmm: string) => new Date(`2026-12-13T${hhmm}:00+07:00`);

describe("getSleepPhase", () => {
  it("returns null when bedtime is not set", () => {
    expect(getSleepPhase(null, atHcm("22:30"), HCM)).toBeNull();
    expect(getSleepPhase(undefined, atHcm("22:30"), HCM)).toBeNull();
    expect(getSleepPhase("", atHcm("22:30"), HCM)).toBeNull();
  });

  it.each([
    ["14:59", "day"],
    ["15:00", "caffeineLate"],
    ["21:59", "caffeineLate"],
    ["22:00", "windDown"],
    ["04:59", "windDown"],
    ["05:00", "day"],
  ])("bedtime 23:00 at %s is %s", (time, phase) => {
    expect(getSleepPhase("23:00", atHcm(time), HCM)).toBe(phase);
  });

  it("wraps windows past midnight for a 00:30 bedtime", () => {
    expect(getSleepPhase("00:30", atHcm("23:30"), HCM)).toBe("windDown");
    expect(getSleepPhase("00:30", atHcm("16:30"), HCM)).toBe("caffeineLate");
  });

  it("covers every minute with exactly the expected window sizes", () => {
    const counts = { day: 0, caffeineLate: 0, windDown: 0 };
    const start = atHcm("00:00").getTime();
    for (let m = 0; m < 1440; m++) {
      const phase = getSleepPhase("00:30", new Date(start + m * 60_000), HCM);
      counts[phase!]++;
    }
    expect(counts).toEqual({ windDown: 420, caffeineLate: 420, day: 600 });
  });

  it("uses the owner's timezone, not server time", () => {
    const instant = new Date("2026-12-13T15:30:00Z");
    expect(getSleepPhase("23:00", instant, HCM)).toBe("windDown"); // 22:30 local
    expect(getSleepPhase("23:00", instant, "UTC")).toBe("caffeineLate"); // 15:30 local
  });
});
