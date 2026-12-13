import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    checkIn: { create: vi.fn(), findFirst: vi.fn() },
    setting: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn() },
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import { getTodayCheckIn } from "@/lib/services/check-ins";
import { Route as CheckInsRoute } from "@/routes/api/check-ins";

type Handler = (ctx: { request: Request }) => Promise<Response>;

function handlers() {
  const server = CheckInsRoute.options.server as
    | { handlers?: { GET?: Handler; POST?: Handler } }
    | undefined;
  const { GET, POST } = server?.handlers ?? {};
  if (!GET || !POST) throw new Error("check-ins GET/POST handlers are missing");
  return { GET, POST };
}

function post(body: unknown) {
  return handlers().POST({
    request: new Request("http://localhost/api/check-ins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

describe("check-ins", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
    mockDb.checkIn.create.mockImplementation(async ({ data }) => ({
      id: "ci-1",
      createdAt: new Date("2026-12-13T18:30:00.000Z"),
      ...data,
    }));
  });

  it("getTodayCheckIn reads only the user's local day, newest first, and returns null when none", async () => {
    mockDb.checkIn.findFirst.mockResolvedValue(null);
    // 18:30Z is 01:30 on 2026-12-14 in Ho Chi Minh (UTC+7)
    const row = await getTodayCheckIn("Asia/Ho_Chi_Minh", new Date("2026-12-13T18:30:00.000Z"));

    expect(row).toBeNull();
    expect(mockDb.checkIn.findFirst).toHaveBeenCalledWith({
      where: {
        createdAt: {
          gte: new Date("2026-12-13T17:00:00.000Z"),
          lt: new Date("2026-12-14T17:00:00.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("GET returns { checkIn: null } when there is no check-in today", async () => {
    mockDb.checkIn.findFirst.mockResolvedValue(null);
    const res = await handlers().GET({ request: new Request("http://localhost/api/check-ins") });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkIn: null });
  });

  it("POST stores valence null when omitted and keeps a given valence", async () => {
    const first = await post({ energy: 2 });
    expect(first.status).toBe(200);
    expect(mockDb.checkIn.create).toHaveBeenLastCalledWith({ data: { energy: 2, valence: null } });
    expect(await first.json()).toEqual({
      checkIn: { id: "ci-1", energy: 2, valence: null, createdAt: "2026-12-13T18:30:00.000Z" },
    });

    const second = await post({ energy: 3, valence: -2 });
    expect(second.status).toBe(200);
    expect(mockDb.checkIn.create).toHaveBeenLastCalledWith({ data: { energy: 3, valence: -2 } });
  });

  it.each([
    { energy: 0 },
    { energy: 4 },
    { energy: 1.5 },
    { energy: 2, valence: 3 },
    { valence: 1 },
  ])("POST rejects %j with 400 and writes no row", async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(mockDb.checkIn.create).not.toHaveBeenCalled();
  });
});
