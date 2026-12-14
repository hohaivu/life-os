import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Row = { itemId: string | null; durationMinutes: number; startedAt: Date; endedAt: Date };
type Where = { startedAt: { gte: Date; lt: Date } };

// In-memory FocusSession table: totals are derived from the stored rows, never preset.
const { rows, mockDb, mockRequireAuth } = vi.hoisted(() => {
  const rows: Row[] = [];
  const inDay = (where: Where) =>
    rows.filter((r) => r.startedAt >= where.startedAt.gte && r.startedAt < where.startedAt.lt);
  const focusSession = {
    create: vi.fn(async ({ data }: { data: Row }) => {
      rows.push(data);
      return { id: `fs-${rows.length}`, ...data };
    }),
    count: vi.fn(async ({ where }: { where: Where }) => inDay(where).length),
    aggregate: vi.fn(async ({ where }: { where: Where }) => {
      const day = inDay(where);
      return {
        _count: day.length,
        _sum: {
          durationMinutes: day.length ? day.reduce((s, r) => s + r.durationMinutes, 0) : null,
        },
      };
    }),
  };
  const mockDb = {
    focusSession,
    // Rolls back on throw, like Prisma's interactive transaction.
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const snapshot = rows.length;
      try {
        return await fn(mockDb);
      } catch (e) {
        rows.length = snapshot;
        throw e;
      }
    }),
  };
  return { rows, mockDb, mockRequireAuth: vi.fn() };
});

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));
vi.mock("@/lib/services/life", () => ({ loadUserTimezone: async () => "Asia/Ho_Chi_Minh" }));

import { getTodayFocusStats } from "@/lib/services/focus-sessions";
import { Route as FocusSessionsRoute } from "@/routes/api/focus-sessions";

type Handler = (ctx: { request: Request }) => Promise<Response>;

function post(body: unknown) {
  const server = FocusSessionsRoute.options.server as { handlers?: { POST?: Handler } } | undefined;
  const POST = server?.handlers?.POST;
  if (!POST) throw new Error("focus-sessions POST handler is missing");
  return POST({
    request: new Request("http://localhost/api/focus-sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

// Local day 2026-12-14 in Ho Chi Minh (UTC+7) is [2026-12-13T17:00Z, 2026-12-14T17:00Z).
const DAY_START = new Date("2026-12-13T17:00:00.000Z");
const NEXT_START = new Date("2026-12-14T17:00:00.000Z");
const row = (startedAt: Date, durationMinutes: number): Row => ({
  itemId: null,
  durationMinutes,
  startedAt,
  endedAt: new Date(startedAt.getTime() + durationMinutes * 60_000),
});
const FIXTURE = [
  row(new Date(DAY_START.getTime() - 1), 40), // last ms of the previous day: excluded
  row(DAY_START, 25), // first ms of the day: included
  row(new Date("2026-12-14T03:00:00.000Z"), 15),
  row(new Date(NEXT_START.getTime() - 1), 10), // last ms of the day: included
  row(NEXT_START, 30), // first ms of the next day: excluded
];

describe("focus sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rows.length = 0;
    rows.push(...FIXTURE);
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
  });

  afterEach(() => vi.useRealTimers());

  it("getTodayFocusStats sums only rows inside both local-day boundaries", async () => {
    const stats = await getTodayFocusStats(
      "Asia/Ho_Chi_Minh",
      new Date("2026-12-14T08:00:00.000Z"),
    );
    expect(stats).toEqual({ sessions: 3, minutes: 50 });
  });

  it("getTodayFocusStats returns zeros for a day with no rows", async () => {
    const stats = await getTodayFocusStats(
      "Asia/Ho_Chi_Minh",
      new Date("2026-12-20T08:00:00.000Z"),
    );
    expect(stats).toEqual({ sessions: 0, minutes: 0 });
  });

  it("POST stores the session and returns totals that include it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T08:00:00.000Z"));

    const res = await post({ itemId: "item-1", durationMinutes: 25 });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessions: 4, minutes: 75 });
    expect(rows.at(-1)).toEqual({
      itemId: "item-1",
      durationMinutes: 25,
      startedAt: new Date("2026-12-14T07:35:00.000Z"),
      endedAt: new Date("2026-12-14T08:00:00.000Z"),
    });
  });

  it("POST stores itemId null when absent", async () => {
    await post({ durationMinutes: 5 });
    expect(rows.at(-1)?.itemId).toBeNull();
  });

  it("POST keeps no row when the totals read fails", async () => {
    mockDb.focusSession.aggregate.mockRejectedValueOnce(new Error("db down"));
    await expect(post({ durationMinutes: 25 })).rejects.toThrow("db down");
    expect(rows).toEqual(FIXTURE);
  });

  it.each([
    { durationMinutes: 0 },
    { durationMinutes: 181 },
    { durationMinutes: 2.5 },
    {},
    { itemId: "", durationMinutes: 25 },
  ])("POST rejects %j with 400 and writes no row", async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(mockDb.focusSession.create).not.toHaveBeenCalled();
  });
});
