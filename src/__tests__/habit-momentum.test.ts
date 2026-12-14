import { describe, expect, it } from "vite-plus/test";
import { computeHabitMomentum, habitLevelWindow } from "@/lib/habit-momentum";

const at = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe("computeHabitMomentum", () => {
  it("returns 7 days oldest first with today last and ignores logs outside the window", () => {
    const result = computeHabitMomentum(
      [
        { date: at("2026-07-01"), level: "normal" },
        { date: at("2026-06-25"), level: "minimum" },
        { date: at("2026-06-24"), level: "normal" },
        { date: at("2026-07-02"), level: "normal" },
      ],
      "2026-07-01",
    );
    expect(result).toEqual(["minimum", null, null, null, null, null, "normal"]);
  });

  it("treats missing or unknown level as normal and normal wins over minimum regardless of order", () => {
    const logs = [
      { date: at("2026-06-30"), level: "minimum" },
      { date: at("2026-06-30"), level: "normal" },
      { date: "2026-06-29T00:00:00.000Z" },
      { date: at("2026-06-28"), level: "weird" },
    ];
    const expected = [null, null, null, "normal", "normal", "normal", null];
    expect(computeHabitMomentum(logs, "2026-07-01")).toEqual(expected);
    expect(computeHabitMomentum([...logs].reverse(), "2026-07-01")).toEqual(expected);
  });

  it("always returns exactly 7 entries, even with no logs", () => {
    expect(computeHabitMomentum([], "2026-07-01")).toEqual(Array(7).fill(null));
  });
});

describe("habitLevelWindow", () => {
  it("spans month boundaries over a 35-day window with today last", () => {
    const result = habitLevelWindow(
      [
        { date: at("2026-02-27"), level: "minimum" },
        { date: at("2026-03-02"), level: "normal" },
      ],
      "2026-03-02",
      35,
    );
    expect(result).toHaveLength(35);
    expect(result[31]).toBe("minimum");
    expect(result[34]).toBe("normal");
    expect(result.filter(Boolean)).toHaveLength(2);
  });
});
