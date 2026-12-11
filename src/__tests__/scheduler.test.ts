import { describe, expect, it, vi } from "vite-plus/test";
import {
  advanceRecurringDate,
  computeSevenDayConsistency,
  runScheduler,
  stepRecurrenceDate,
} from "@/lib/services/scheduler";

describe("scheduler service", () => {
  it("uses date-fns calendar-accurate monthly, weekly, and yearly rollovers", () => {
    // Jan 31 -> Feb 28 (non-leap year 2025)
    const jan31 = new Date("2025-01-31T09:00:00.000Z");
    const febNext = stepRecurrenceDate(jan31, "monthly");
    expect(febNext.toISOString().slice(0, 10)).toBe("2025-02-28");

    // Leap day Feb 29 2024 + 1 year -> Feb 28 2025
    const leapDay = new Date("2024-02-29T09:00:00.000Z");
    const nextYear = stepRecurrenceDate(leapDay, "yearly");
    expect(nextYear.toISOString().slice(0, 10)).toBe("2025-02-28");

    // Weekly rollover across multiple missed weeks catches up past `now`
    const oldWeekly = new Date("2025-01-01T09:00:00.000Z");
    const now = new Date("2025-01-20T09:00:00.000Z");
    const caughtUp = advanceRecurringDate(oldWeekly, "weekly", now);
    expect(caughtUp.toISOString().slice(0, 10)).toBe("2025-01-22");
  });

  it("computes gentle 7-day habit consistency % without punitive streak resets", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const logs = [
      new Date("2026-12-10T00:00:00.000Z"),
      new Date("2026-12-09T00:00:00.000Z"),
      new Date("2026-12-06T00:00:00.000Z"),
      new Date("2026-12-05T00:00:00.000Z"),
      // Out-of-window log should be ignored
      new Date("2026-11-01T00:00:00.000Z"),
    ];

    // 4 out of 7 days = 57%
    expect(computeSevenDayConsistency(logs, now)).toBe(57);
    expect(computeSevenDayConsistency([], now)).toBe(0);
  });

  it("runScheduler advances recurring finance & tasks and preserves habit streak (never resets to 0)", async () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const updates: Array<{ where: { id: string }; data: Record<string, unknown> }> = [];

    const prismaMock = {
      item: {
        findMany: vi
          .fn()
          // 1. recurring finances
          .mockResolvedValueOnce([
            {
              id: "fin-1",
              title: "Rent",
              dueDate: new Date("2026-11-30T09:00:00.000Z"),
              recurrenceRule: null,
              metadata: JSON.stringify({ recurring: "monthly" }),
            },
          ])
          // 2. recurring tasks
          .mockResolvedValueOnce([
            {
              id: "task-1",
              title: "Weekly review",
              dueDate: new Date("2026-12-01T09:00:00.000Z"),
              recurrenceRule: "weekly",
              metadata: null,
            },
          ])
          // 3. habits (missed > 2 days, has existing streak: 12)
          .mockResolvedValueOnce([
            {
              id: "hab-1",
              title: "Meditate",
              metadata: JSON.stringify({ streak: 12, target: 10 }),
              habitLogs: [
                { date: new Date("2026-12-05T00:00:00.000Z") },
                { date: new Date("2026-12-04T00:00:00.000Z") },
              ],
            },
          ]),
        update: vi.fn(async (args) => {
          updates.push(args);
          return {};
        }),
      },
    };

    const result = await runScheduler(prismaMock as never, now);
    expect(result.summary.financeUpdated).toBe(1);
    expect(result.summary.tasksUpdated).toBe(1);
    expect(result.summary.habitsEvaluated).toBe(1);

    const habitUpdate = updates.find((u) => u.where.id === "hab-1");
    expect(habitUpdate).toBeDefined();
    const updatedMeta = JSON.parse(String(habitUpdate?.data.metadata));
    expect(updatedMeta.streak).toBe(12); // NEVER reset to 0!
    expect(updatedMeta.consistency7d).toBe(29); // 2/7 days -> 29%
  });
});
