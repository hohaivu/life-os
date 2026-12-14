import { describe, expect, it, vi } from "vite-plus/test";
import { advanceRecurringDate, stepRecurrenceDate } from "@/lib/recurrence";
import { computeSevenDayConsistency, runScheduler } from "@/lib/services/scheduler";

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
      financeBudget: { findMany: vi.fn().mockResolvedValue([]) },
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

  it("runScheduler still advances tasks and habits when the fund rollover fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const prismaMock = {
      financeBudget: { findMany: vi.fn().mockRejectedValue(new Error("numeric field overflow")) },
      item: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: "task-1",
              title: "Weekly review",
              dueDate: new Date("2026-12-01T09:00:00.000Z"),
              recurrenceRule: "weekly",
              metadata: null,
            },
          ])
          .mockResolvedValueOnce([
            { id: "hab-1", title: "Meditate", metadata: null, habitLogs: [] },
          ]),
        update: vi.fn(async () => ({})),
      },
    };

    const result = await runScheduler(prismaMock as never, new Date("2026-12-10T12:00:00.000Z"));
    expect(result.summary).toMatchObject({
      fundsRolledOver: 0,
      tasksUpdated: 1,
      habitsEvaluated: 1,
    });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("runScheduler anchors 7-day habit window and consistency in the supplied timezone", async () => {
    // 2026-12-10T18:00:00Z is 2026-12-11 01:00 in Asia/Ho_Chi_Minh (day 2026-12-11),
    // and 2026-12-10 10:00 in America/Los_Angeles (day 2026-12-10).
    const now = new Date("2026-12-10T18:00:00.000Z");

    const vnUpdates: Array<{ where: { id: string }; data: Record<string, unknown> }> = [];
    const vnPrisma = {
      financeBudget: { findMany: vi.fn().mockResolvedValue([]) },
      item: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: "hab-vn",
              title: "Evening read",
              metadata: JSON.stringify({ streak: 5 }),
              habitLogs: [{ date: new Date("2026-12-11T00:00:00.000Z") }],
            },
          ]),
        update: vi.fn(async (args) => {
          vnUpdates.push(args);
          return {};
        }),
      },
    };

    await runScheduler(vnPrisma as never, now, "Asia/Ho_Chi_Minh");
    const vnHabitQuery = vnPrisma.item.findMany.mock.calls[2]?.[0] as {
      include: { habitLogs: { where: { date: { gte: Date } } } };
    };
    expect(vnHabitQuery.include.habitLogs.where.date.gte.toISOString()).toBe(
      "2026-12-05T00:00:00.000Z",
    );
    expect(vnUpdates).toHaveLength(1);
    expect(JSON.parse(String(vnUpdates[0]?.data.metadata))).toEqual({
      streak: 5,
      consistency7d: 14,
    });

    const laUpdates: Array<{ where: { id: string }; data: Record<string, unknown> }> = [];
    const laPrisma = {
      financeBudget: { findMany: vi.fn().mockResolvedValue([]) },
      item: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: "hab-la",
              title: "Evening read",
              metadata: JSON.stringify({ streak: 5, consistency7d: 14 }),
              habitLogs: [{ date: new Date("2026-12-11T00:00:00.000Z") }],
            },
          ]),
        update: vi.fn(async (args) => {
          laUpdates.push(args);
          return {};
        }),
      },
    };

    await runScheduler(laPrisma as never, now, "America/Los_Angeles");
    const laHabitQuery = laPrisma.item.findMany.mock.calls[2]?.[0] as {
      include: { habitLogs: { where: { date: { gte: Date } } } };
    };
    expect(laHabitQuery.include.habitLogs.where.date.gte.toISOString()).toBe(
      "2026-12-04T00:00:00.000Z",
    );
    expect(laUpdates).toHaveLength(1);
    expect(JSON.parse(String(laUpdates[0]?.data.metadata))).toEqual({
      streak: 5,
      consistency7d: 0,
    });
  });
});
