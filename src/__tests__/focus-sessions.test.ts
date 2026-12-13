import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    focusSession: { create: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
    setting: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn() },
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import { getTodayFocusStats, recordFocusSession } from "@/lib/services/focus-sessions";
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

describe("focus sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
    mockDb.focusSession.create.mockImplementation(async ({ data }) => ({ id: "fs-1", ...data }));
    mockDb.focusSession.count.mockResolvedValue(0);
    mockDb.focusSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: null } });
  });

  it("recordFocusSession ends now, starts duration earlier and stores itemId null when absent", async () => {
    const now = new Date("2026-12-13T10:00:00.000Z");
    await recordFocusSession({ durationMinutes: 25 }, now);

    expect(mockDb.focusSession.create).toHaveBeenCalledWith({
      data: {
        itemId: null,
        durationMinutes: 25,
        startedAt: new Date("2026-12-13T09:35:00.000Z"),
        endedAt: now,
      },
    });
  });

  it("getTodayFocusStats counts the user's local day and returns zeros with no rows", async () => {
    // 18:30Z is 01:30 on 2026-12-14 in Ho Chi Minh (UTC+7)
    const stats = await getTodayFocusStats(
      "Asia/Ho_Chi_Minh",
      new Date("2026-12-13T18:30:00.000Z"),
    );

    const where = {
      startedAt: {
        gte: new Date("2026-12-13T17:00:00.000Z"),
        lt: new Date("2026-12-14T17:00:00.000Z"),
      },
    };
    expect(stats).toEqual({ sessions: 0, minutes: 0 });
    expect(mockDb.focusSession.count).toHaveBeenCalledWith({ where });
    expect(mockDb.focusSession.aggregate).toHaveBeenCalledWith({
      where,
      _sum: { durationMinutes: true },
    });
  });

  it("POST records the session and returns the fresh day totals", async () => {
    mockDb.focusSession.count.mockResolvedValue(2);
    mockDb.focusSession.aggregate.mockResolvedValue({ _sum: { durationMinutes: 50 } });

    const res = await post({ itemId: "item-1", durationMinutes: 25 });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessions: 2, minutes: 50 });
    expect(mockDb.focusSession.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ itemId: "item-1", durationMinutes: 25 }),
    });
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
