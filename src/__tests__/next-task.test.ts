import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import {
  type CalendarEventRow,
  type CalendarEventsDbClient,
  computeFreeMinutes,
  loadFreeMinutes,
  loadNextTaskCandidates,
  type NextTaskCandidate,
  type NextTaskDbClient,
  type NextTaskDbRow,
  pickMainAndLight,
} from "@/lib/services/next-task";

const { mockRouteDb, mockRouteRequireAuth } = vi.hoisted(() => ({
  mockRouteDb: {
    user: { findFirst: vi.fn() },
    setting: { findUnique: vi.fn() },
    item: { findMany: vi.fn<() => Promise<NextTaskDbRow[]>>() },
  },
  mockRouteRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockRouteDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRouteRequireAuth,
}));

import { Route as NextTaskRoute } from "@/routes/api/next-task";

function makeCandidate(overrides: Partial<NextTaskCandidate> & { id: string }): NextTaskCandidate {
  return {
    title: `Task ${overrides.id}`,
    dueDate: null,
    priority: 1,
    energy: 0,
    durationMinutes: null,
    rescheduleCount: 0,
    commitment: "commit",
    hardDeadline: false,
    promisedTo: null,
    domain: "work",
    ...overrides,
  };
}

describe("pickMainAndLight", () => {
  const timezone = "Asia/Ho_Chi_Minh";
  const now = new Date("2026-12-13T03:00:00.000Z"); // 10:00 ICT
  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone(now, timezone);

  it("returns { main: null, light: null } on an empty list without throwing", () => {
    expect(pickMainAndLight([], { todayStart, todayEnd })).toEqual({
      main: null,
      light: null,
      intensity: "normal",
    });
    expect(pickMainAndLight([], { todayStart, todayEnd, energy: 1 })).toEqual({
      main: null,
      light: null,
      intensity: "light",
    });
  });

  it("ranks tasks due today or earlier above higher-priority tasks due later or undated", () => {
    const overdueLow = makeCandidate({
      id: "task-overdue",
      priority: 0,
      dueDate: new Date("2026-12-12T08:00:00.000Z"),
    });
    const dueEndOfToday = makeCandidate({
      id: "task-today-end",
      priority: 0,
      dueDate: new Date(todayEnd.getTime()),
    });
    const tomorrowUrgent = makeCandidate({
      id: "task-tomorrow",
      priority: 4,
      dueDate: new Date(todayEnd.getTime() + 60_000),
      durationMinutes: 10,
    });
    const undatedUrgent = makeCandidate({
      id: "task-undated",
      priority: 4,
      dueDate: null,
      energy: 1,
    });

    const picked = pickMainAndLight([undatedUrgent, tomorrowUrgent, dueEndOfToday, overdueLow], {
      todayStart,
      todayEnd,
    });

    expect(picked.main?.id).toBe("task-overdue");
    expect(picked.light?.id).toBe("task-tomorrow");

    // When only today-end vs urgent-future exist, due today-end still wins main
    const pickedTodayEnd = pickMainAndLight([undatedUrgent, tomorrowUrgent, dueEndOfToday], {
      todayStart,
      todayEnd,
    });
    expect(pickedTodayEnd.main?.id).toBe("task-today-end");
  });

  it("breaks ties deterministically across any input permutation without mutating input", () => {
    const a = makeCandidate({
      id: "a-task",
      priority: 3,
      dueDate: new Date("2026-12-13T05:00:00.000Z"),
      durationMinutes: 10,
    });
    const b = makeCandidate({
      id: "b-task",
      priority: 3,
      dueDate: new Date("2026-12-13T05:00:00.000Z"),
      durationMinutes: 10,
    });
    const c = makeCandidate({
      id: "c-task",
      priority: 2,
      dueDate: new Date("2026-12-13T04:00:00.000Z"),
      durationMinutes: 10,
    });
    const d = makeCandidate({
      id: "d-task",
      priority: 1,
      dueDate: null,
      durationMinutes: 15,
    });

    const baselineOrder = [a, b, c, d];
    const reversedOrder = [d, c, b, a];
    const mixedOrder = [c, a, d, b];
    const snapshot = [...mixedOrder];

    const baseline = pickMainAndLight(baselineOrder, { todayStart, todayEnd });
    const reversed = pickMainAndLight(reversedOrder, { todayStart, todayEnd });
    const mixed = pickMainAndLight(mixedOrder, { todayStart, todayEnd });

    expect(mixedOrder).toEqual(snapshot);
    expect(baseline.main?.id).toBe("a-task");
    expect(baseline.light?.id).toBe("b-task");
    expect(reversed).toEqual(baseline);
    expect(mixed).toEqual(baseline);
  });

  it("selects a distinct light task with smallest durationMinutes (<= 15 or energy === 1)", () => {
    const mainTask = makeCandidate({
      id: "m1",
      priority: 4,
      dueDate: new Date("2026-12-13T02:00:00.000Z"),
      durationMinutes: 5,
      energy: 1,
    });
    const energyOneUnknownDuration = makeCandidate({
      id: "l-unknown",
      durationMinutes: null,
      energy: 1,
    });
    const fifteenMinTask = makeCandidate({
      id: "l-15",
      durationMinutes: 15,
      energy: 3,
    });
    const tenMinTask = makeCandidate({
      id: "l-10",
      durationMinutes: 10,
      energy: 2,
    });
    const twentyMinEnergyOne = makeCandidate({
      id: "l-20-e1",
      durationMinutes: 20,
      energy: 1,
    });

    // Known <= 15m beats unknown duration even if energy=1, and smallest duration wins
    const picked = pickMainAndLight(
      [mainTask, energyOneUnknownDuration, twentyMinEnergyOne, fifteenMinTask, tenMinTask],
      { todayStart, todayEnd },
    );
    expect(picked.main?.id).toBe("m1");
    expect(picked.light?.id).toBe("l-10");
    expect(picked.light?.id).not.toBe(picked.main?.id);

    // When only energy=1 (unknown duration) vs energy=1 (20m) exist, known duration sorts before null
    const pickedEnergyFallback = pickMainAndLight(
      [mainTask, energyOneUnknownDuration, twentyMinEnergyOne],
      { todayStart, todayEnd },
    );
    expect(pickedEnergyFallback.light?.id).toBe("l-20-e1");

    // When only energy=1 with null duration exists besides main, it becomes light
    const pickedNullEnergyOne = pickMainAndLight([mainTask, energyOneUnknownDuration], {
      todayStart,
      todayEnd,
    });
    expect(pickedNullEnergyOne.light?.id).toBe("l-unknown");
  });

  it("returns light: null when no remaining task has durationMinutes <= 15 or energy === 1", () => {
    const mainTask = makeCandidate({
      id: "main",
      priority: 3,
      durationMinutes: 5,
      energy: 1,
    });
    const unsetEnergyLong = makeCandidate({
      id: "long-unset",
      priority: 2,
      durationMinutes: 30,
      energy: 0, // unset counts as unknown, NOT light
    });
    const unsetEnergyNullDuration = makeCandidate({
      id: "null-unset",
      priority: 1,
      durationMinutes: null,
      energy: 0,
    });

    const picked = pickMainAndLight([mainTask, unsetEnergyLong, unsetEnergyNullDuration], {
      todayStart,
      todayEnd,
    });
    expect(picked.main?.id).toBe("main");
    expect(picked.light).toBeNull();

    const single = pickMainAndLight([mainTask], { todayStart, todayEnd });
    expect(single.main?.id).toBe("main");
    expect(single.light).toBeNull();
  });

  it("changes only intensity when opts.energy varies across 1, 2, 3, and undefined", () => {
    const tasks = [
      makeCandidate({
        id: "main-high-energy",
        priority: 4,
        energy: 3,
        durationMinutes: 60,
        dueDate: new Date("2026-12-13T04:00:00.000Z"),
      }),
      makeCandidate({
        id: "light-low-energy",
        priority: 1,
        energy: 1,
        durationMinutes: 10,
      }),
    ];

    const resUndefined = pickMainAndLight(tasks, { todayStart, todayEnd });
    const res1 = pickMainAndLight(tasks, { todayStart, todayEnd, energy: 1 });
    const res2 = pickMainAndLight(tasks, { todayStart, todayEnd, energy: 2 });
    const res3 = pickMainAndLight(tasks, { todayStart, todayEnd, energy: 3 });

    expect(res1.intensity).toBe("light");
    expect(res2.intensity).toBe("normal");
    expect(res3.intensity).toBe("normal");
    expect(resUndefined.intensity).toBe("normal");

    expect(res1.main).toEqual(resUndefined.main);
    expect(res2.main).toEqual(resUndefined.main);
    expect(res3.main).toEqual(resUndefined.main);

    expect(res1.light).toEqual(resUndefined.light);
    expect(res2.light).toEqual(resUndefined.light);
    expect(res3.light).toEqual(resUndefined.light);
  });

  it("never picks idea or want tasks as main or light", () => {
    const ideaUrgent = makeCandidate({
      id: "idea-1",
      commitment: "idea",
      priority: 4,
      hardDeadline: true,
      promisedTo: "Minh",
      dueDate: new Date("2026-12-13T05:00:00.000Z"),
      durationMinutes: 5,
      energy: 1,
    });
    const wantLight = makeCandidate({
      id: "want-1",
      commitment: "want",
      priority: 4,
      durationMinutes: 5,
      energy: 1,
    });
    const committed = makeCandidate({
      id: "commit-1",
      commitment: "commit",
      priority: 1,
      durationMinutes: 45,
      energy: 2,
    });

    const onlyNonCommitted = pickMainAndLight([ideaUrgent, wantLight], {
      todayStart,
      todayEnd,
    });
    expect(onlyNonCommitted.main).toBeNull();
    expect(onlyNonCommitted.light).toBeNull();

    const mixed = pickMainAndLight([ideaUrgent, wantLight, committed], {
      todayStart,
      todayEnd,
    });
    expect(mixed.main?.id).toBe("commit-1");
    expect(mixed.light).toBeNull();
  });

  it("ranks hardDeadline or promisedTo due today ahead of higher-priority soft tasks due today", () => {
    const softUrgentToday = makeCandidate({
      id: "soft-urgent-today",
      commitment: "scheduled",
      priority: 4,
      dueDate: new Date("2026-12-13T08:00:00.000Z"),
      durationMinutes: 15,
    });
    const hardLowToday = makeCandidate({
      id: "hard-low-today",
      commitment: "commit",
      priority: 0,
      hardDeadline: true,
      dueDate: new Date(todayEnd.getTime()),
    });
    const promisedLowToday = makeCandidate({
      id: "promised-low-today",
      commitment: "commit",
      priority: 0,
      promisedTo: "Lan",
      dueDate: new Date("2026-12-13T10:00:00.000Z"),
    });
    const hardTomorrow = makeCandidate({
      id: "hard-tomorrow",
      commitment: "commit",
      priority: 4,
      hardDeadline: true,
      dueDate: new Date(todayEnd.getTime() + 60_000),
    });

    const hardVsSoft = pickMainAndLight([softUrgentToday, hardLowToday, hardTomorrow], {
      todayStart,
      todayEnd,
      energy: 1,
    });
    expect(hardVsSoft.main?.id).toBe("hard-low-today");
    expect(hardVsSoft.light?.id).toBe("soft-urgent-today");
    expect(hardVsSoft.intensity).toBe("light");

    const promisedVsSoft = pickMainAndLight([softUrgentToday, promisedLowToday], {
      todayStart,
      todayEnd,
    });
    expect(promisedVsSoft.main?.id).toBe("promised-low-today");

    // A hardDeadline due tomorrow does not beat a soft task due today
    const futureHardVsTodaySoft = pickMainAndLight([hardTomorrow, softUrgentToday], {
      todayStart,
      todayEnd,
    });
    expect(futureHardVsTodaySoft.main?.id).toBe("soft-urgent-today");
  });
});

describe("pickMainAndLight with calendar free minutes", () => {
  const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone(
    new Date("2026-12-13T03:00:00.000Z"),
    "Asia/Ho_Chi_Minh",
  );
  const tasks = [
    makeCandidate({ id: "main", priority: 4, energy: 3, durationMinutes: 60 }),
    makeCandidate({ id: "light", priority: 1, energy: 1, durationMinutes: 10 }),
  ];

  it("is light below 30 free minutes, normal at 30 or with no event, and never changes main or light", () => {
    for (const energy of [1, 2, 3, undefined] as const) {
      const before = pickMainAndLight(tasks, { todayStart, todayEnd, energy });
      expect(pickMainAndLight(tasks, { todayStart, todayEnd, energy, freeMinutes: null })).toEqual(
        before,
      );
      for (const freeMinutes of [0, 29, 30, 120]) {
        const res = pickMainAndLight(tasks, { todayStart, todayEnd, energy, freeMinutes });
        expect(res.main?.id).toBe("main");
        expect(res.light?.id).toBe("light");
        expect(res.intensity).toBe(energy === 1 || freeMinutes < 30 ? "light" : "normal");
      }
    }
  });
});

describe("computeFreeMinutes", () => {
  const now = new Date("2026-12-13T03:00:00.000Z");
  const event = (id: string, start: string, end: string | null): CalendarEventRow => ({
    id,
    title: `Event ${id}`,
    timeBlockStart: new Date(start),
    timeBlockEnd: end ? new Date(end) : null,
  });

  it("returns 0 and the current event while now is inside an event", () => {
    expect(
      computeFreeMinutes(
        [
          event("later", "2026-12-13T03:10:00.000Z", "2026-12-13T03:30:00.000Z"),
          event("now", "2026-12-13T02:30:00.000Z", "2026-12-13T03:30:00.000Z"),
        ],
        now,
      ),
    ).toEqual({
      freeMinutes: 0,
      nextEvent: { id: "now", title: "Event now", startsAt: "2026-12-13T02:30:00.000Z" },
    });
  });

  it("returns whole minutes until the earliest upcoming event and ignores ended events", () => {
    const res = computeFreeMinutes(
      [
        event("ended", "2026-12-13T02:00:00.000Z", "2026-12-13T02:59:00.000Z"),
        event("far", "2026-12-13T05:00:00.000Z", null),
        event("soon", "2026-12-13T03:20:30.000Z", "2026-12-13T04:00:00.000Z"),
      ],
      now,
    );
    expect(res.freeMinutes).toBe(20);
    expect(res.nextEvent?.id).toBe("soon");
  });

  it("returns null when no event is left and 0 for a zero-length event starting now", () => {
    expect(computeFreeMinutes([], now)).toEqual({ freeMinutes: null, nextEvent: null });
    expect(
      computeFreeMinutes(
        [event("ended", "2026-12-13T02:00:00.000Z", "2026-12-13T02:30:00.000Z")],
        now,
      ),
    ).toEqual({ freeMinutes: null, nextEvent: null });
    expect(
      computeFreeMinutes([event("point", "2026-12-13T03:00:00.000Z", null)], now).freeMinutes,
    ).toBe(0);
  });
});

describe("loadFreeMinutes", () => {
  it("queries only active/inbox events with a time block left today", async () => {
    const now = new Date("2026-12-13T03:00:00.000Z");
    const todayEnd = new Date("2026-12-13T16:59:59.999Z");
    const findMany = vi.fn<CalendarEventsDbClient["item"]["findMany"]>().mockResolvedValue([
      { id: "ev-1", title: "Họp", timeBlockStart: now, timeBlockEnd: null, allDay: false },
      { id: "ev-bad", title: "No start", timeBlockStart: null, timeBlockEnd: null, allDay: false },
    ]);

    const result = await loadFreeMinutes(
      { item: { findMany } },
      { now, timezone: "Asia/Ho_Chi_Minh" },
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        type: "event",
        status: { in: ["active", "inbox"] },
        timeBlockStart: { not: null, lt: todayEnd },
        OR: [{ timeBlockEnd: { gt: now } }, { timeBlockEnd: null, timeBlockStart: { gte: now } }],
      },
      select: { id: true, title: true, timeBlockStart: true, timeBlockEnd: true, allDay: true },
      orderBy: { timeBlockStart: "asc" },
      take: 20,
    });
    expect(result).toEqual({
      freeMinutes: 0,
      nextEvent: { id: "ev-1", title: "Họp", startsAt: now.toISOString() },
    });
  });

  it("ignores all-day events for free minutes and the next event", async () => {
    const now = new Date("2026-12-13T03:00:00.000Z");
    const findMany = vi.fn<CalendarEventsDbClient["item"]["findMany"]>().mockResolvedValue([
      {
        id: "birthday",
        title: "Sinh nhật",
        timeBlockStart: new Date("2026-12-13T00:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-14T00:00:00.000Z"),
        allDay: true,
      },
      {
        id: "standup",
        title: "Standup",
        timeBlockStart: new Date("2026-12-13T04:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-13T04:30:00.000Z"),
        allDay: false,
      },
    ]);

    const result = await loadFreeMinutes(
      { item: { findMany } },
      { now, timezone: "Asia/Ho_Chi_Minh" },
    );

    expect(result).toEqual({
      freeMinutes: 60,
      nextEvent: { id: "standup", title: "Standup", startsAt: "2026-12-13T04:00:00.000Z" },
    });
  });
});

describe("loadNextTaskCandidates", () => {
  it("loads active committed/scheduled tasks (take: 100), maps domain keys, and computes timezone day bounds", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "t1",
        title: "Prepare report",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 3,
        energy: 2,
        durationMinutes: 45,
        rescheduleCount: 1,
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "Minh",
        domain: { key: "work" },
      },
      {
        id: "t2",
        title: "Stretch",
        dueDate: null,
        priority: 1,
        energy: 1,
        durationMinutes: 10,
        rescheduleCount: 0,
        commitment: "scheduled",
        hardDeadline: false,
        promisedTo: null,
        domain: null,
      },
    ]);

    const fakeDb: NextTaskDbClient = {
      item: { findMany },
    };

    const now = new Date("2026-12-13T03:00:00.000Z");
    const result = await loadNextTaskCandidates(fakeDb, {
      now,
      timezone: "Asia/Ho_Chi_Minh",
    });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        type: "task",
        status: "active",
        commitment: { in: ["commit", "scheduled"] },
      },
      select: {
        id: true,
        title: true,
        dueDate: true,
        priority: true,
        energy: true,
        durationMinutes: true,
        rescheduleCount: true,
        commitment: true,
        hardDeadline: true,
        promisedTo: true,
        domain: { select: { key: true } },
      },
      orderBy: [
        { hardDeadline: "desc" },
        { promisedTo: { sort: "asc", nulls: "last" } },
        { dueDate: { sort: "asc", nulls: "last" } },
        { priority: "desc" },
        { id: "asc" },
      ],
      take: 100,
    });
    expect(result.dateKey).toBe("2026-12-13");
    expect(result.todayStart.toISOString()).toBe("2026-12-12T17:00:00.000Z");
    expect(result.todayEnd.toISOString()).toBe("2026-12-13T16:59:59.999Z");
    expect(result.candidates).toEqual([
      {
        id: "t1",
        title: "Prepare report",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 3,
        energy: 2,
        durationMinutes: 45,
        rescheduleCount: 1,
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "Minh",
        domain: "work",
      },
      {
        id: "t2",
        title: "Stretch",
        dueDate: null,
        priority: 1,
        energy: 1,
        durationMinutes: 10,
        rescheduleCount: 0,
        commitment: "scheduled",
        hardDeadline: false,
        promisedTo: null,
        domain: null,
      },
    ]);
  });

  it("keeps due-today tasks inside take: 100 when more than 100 active tasks exist", async () => {
    const timezone = "Asia/Ho_Chi_Minh";
    const now = new Date("2026-12-13T03:00:00.000Z"); // 10:00 ICT

    function makeDbRow(
      overrides: Partial<NextTaskDbRow> & Pick<NextTaskDbRow, "id" | "title">,
    ): NextTaskDbRow {
      return {
        dueDate: null,
        priority: 1,
        energy: 2,
        durationMinutes: 30,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "work" },
        ...overrides,
      };
    }

    type SortSpec = "asc" | "desc" | { sort: "asc" | "desc"; nulls?: "first" | "last" };

    function compareField(aVal: unknown, bVal: unknown, spec: SortSpec): number {
      const sort = typeof spec === "string" ? spec : spec.sort;
      const nulls = typeof spec === "string" ? "last" : (spec.nulls ?? "last");
      const aNull = aVal === null || aVal === undefined;
      const bNull = bVal === null || bVal === undefined;
      if (aNull !== bNull) {
        if (nulls === "first") return aNull ? -1 : 1;
        return aNull ? 1 : -1;
      }
      if (aNull && bNull) return 0;

      const normalize = (v: unknown) =>
        v instanceof Date ? v.getTime() : typeof v === "boolean" ? (v ? 1 : 0) : v;
      const aNorm = normalize(aVal);
      const bNorm = normalize(bVal);
      let cmp = 0;
      if (typeof aNorm === "number" && typeof bNorm === "number") {
        cmp = aNorm - bNorm;
      } else {
        const aStr = String(aNorm);
        const bStr = String(bNorm);
        cmp = aStr < bStr ? -1 : aStr > bStr ? 1 : 0;
      }
      return sort === "asc" ? cmp : -cmp;
    }

    function createSortedDb(tableRows: NextTaskDbRow[]): NextTaskDbClient {
      return {
        item: {
          findMany: async ({ orderBy, take }) => {
            const rows = [...tableRows];
            if (orderBy && orderBy.length > 0) {
              rows.sort((a, b) => {
                const aFields: Record<string, unknown> = { ...a };
                const bFields: Record<string, unknown> = { ...b };
                for (const clause of orderBy) {
                  for (const [field, spec] of Object.entries(clause) as Array<
                    [string, SortSpec | undefined]
                  >) {
                    if (!spec) continue;
                    const cmp = compareField(aFields[field], bFields[field], spec);
                    if (cmp !== 0) return cmp;
                  }
                }
                return 0;
              });
            }
            return rows.slice(0, take);
          },
        },
      };
    }

    // (a) Due-today soft task behind >100 undated/future committed tasks
    const softTableRows: NextTaskDbRow[] = [];
    for (let i = 0; i < 60; i++) {
      softTableRows.push(
        makeDbRow({
          id: `undated-${String(i).padStart(3, "0")}`,
          title: `Undated ${i}`,
          dueDate: null,
          priority: 4,
        }),
      );
    }
    for (let i = 0; i < 50; i++) {
      softTableRows.push(
        makeDbRow({
          id: `future-${String(i).padStart(3, "0")}`,
          title: `Future ${i}`,
          dueDate: new Date("2026-12-20T09:00:00.000Z"),
          priority: 4,
        }),
      );
    }
    softTableRows.push(
      makeDbRow({
        id: "due-today-late-row",
        title: "Due today late row",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 0,
        durationMinutes: 45,
      }),
    );

    const softResult = await loadNextTaskCandidates(createSortedDb(softTableRows), {
      now,
      timezone,
    });
    expect(softResult.candidates).toHaveLength(100);
    expect(softResult.candidates.some((c) => c.id === "due-today-late-row")).toBe(true);
    expect(
      pickMainAndLight(softResult.candidates, {
        todayStart: softResult.todayStart,
        todayEnd: softResult.todayEnd,
      }).main?.id,
    ).toBe("due-today-late-row");

    // (b) Due-today real obligations behind >100 earlier past-due soft tasks
    const obligationTableRows: NextTaskDbRow[] = [];
    for (let i = 0; i < 110; i++) {
      obligationTableRows.push(
        makeDbRow({
          id: `past-soft-${String(i).padStart(3, "0")}`,
          title: `Past soft ${i}`,
          dueDate: new Date("2026-12-01T09:00:00.000Z"),
          priority: 4,
        }),
      );
    }
    obligationTableRows.push(
      makeDbRow({
        id: "promised-today-late-row",
        title: "Promised today late row",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 0,
        promisedTo: "Minh",
      }),
    );
    obligationTableRows.push(
      makeDbRow({
        id: "hard-today-late-row",
        title: "Hard deadline today late row",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 0,
        hardDeadline: true,
      }),
    );

    const obligationResult = await loadNextTaskCandidates(createSortedDb(obligationTableRows), {
      now,
      timezone,
    });
    expect(obligationResult.candidates).toHaveLength(100);
    expect(obligationResult.candidates.some((c) => c.id === "hard-today-late-row")).toBe(true);
    expect(obligationResult.candidates.some((c) => c.id === "promised-today-late-row")).toBe(true);
    expect(
      pickMainAndLight(obligationResult.candidates, {
        todayStart: obligationResult.todayStart,
        todayEnd: obligationResult.todayEnd,
      }).main?.id,
    ).toBe("hard-today-late-row");
  });
});

describe("GET /api/next-task", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function getNextTaskGetHandler() {
    const server = NextTaskRoute.options.server as
      | { handlers?: { GET?: (ctx: { request: Request }) => Promise<Response> } }
      | undefined;
    const get = server?.handlers?.GET;
    if (!get) throw new Error("NextTaskRoute GET handler missing");
    return get;
  }

  it("returns 401 when unauthenticated", async () => {
    mockRouteRequireAuth.mockResolvedValueOnce(null);
    const GET = getNextTaskGetHandler();
    const res = await GET({ request: new Request("http://localhost/api/next-task") });
    expect(res.status).toBe(401);
  });

  it("returns <=1 main + <=1 light matching pickMainAndLight on the same candidates", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-13T03:00:00.000Z");
    vi.setSystemTime(now);

    mockRouteRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
    mockRouteDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({ timezone: "Asia/Ho_Chi_Minh" }),
    });

    const rows: NextTaskDbRow[] = [
      {
        id: "t-main",
        title: "Nộp hồ sơ thuế",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 3,
        energy: 2,
        durationMinutes: 45,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "Minh",
        domain: { key: "work" },
      },
      {
        id: "t-light",
        title: "Dọn 5 email cũ",
        dueDate: new Date("2026-12-15T09:00:00.000Z"),
        priority: 1,
        energy: 1,
        durationMinutes: 15,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "life" },
      },
      {
        id: "t-extra",
        title: "Việc phụ khác",
        dueDate: new Date("2026-12-16T09:00:00.000Z"),
        priority: 1,
        energy: 2,
        durationMinutes: 30,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: null,
      },
    ];
    mockRouteDb.item.findMany.mockResolvedValue(rows);

    const GET = getNextTaskGetHandler();
    const res = await GET({ request: new Request("http://localhost/api/next-task") });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      main: { id: string; hardDeadline: boolean; promisedTo: string | null } | null;
      light: { id: string } | null;
      intensity: string;
    };

    const { start: todayStart, end: todayEnd } = getDayBoundsInTimezone(now, "Asia/Ho_Chi_Minh");
    const expected = pickMainAndLight(
      rows.map((r) => ({ ...r, domain: r.domain?.key ?? null })),
      { todayStart, todayEnd },
    );

    expect(body.main?.id).toBe(expected.main?.id);
    expect(body.main?.hardDeadline).toBe(true);
    expect(body.main?.promisedTo).toBe("Minh");
    expect(body.light?.id).toBe(expected.light?.id);
    expect(body.intensity).toBe(expected.intensity);
  });
});
