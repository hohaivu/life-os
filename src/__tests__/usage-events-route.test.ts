import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: { usageEvent: { create: vi.fn() } },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import { Route as UsageEventsRoute } from "@/routes/api/usage-events";

type Handler = (ctx: { request: Request }) => Promise<Response>;

function post(body: unknown) {
  const server = UsageEventsRoute.options.server as { handlers?: { POST?: Handler } } | undefined;
  const POST = server?.handlers?.POST;
  if (!POST) throw new Error("usage-events POST handler is missing");
  return POST({
    request: new Request("http://localhost/api/usage-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

describe("POST /api/usage-events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
    mockDb.usageEvent.create.mockResolvedValue({ id: "ue-1" });
  });

  it.each([
    { kind: "upkeep", surface: "inbox", durationMs: 5000 },
    { kind: "upkeep", surface: "fix_data", durationMs: 600_000 },
    { kind: "entry_saved", surface: "quick_capture" },
    { kind: "entry_abandoned", surface: "item_editor" },
  ])("stores %j", async (body) => {
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(mockDb.usageEvent.create).toHaveBeenCalledWith({ data: body });
  });

  it.each([
    { kind: "upkeep", surface: "inbox" },
    { kind: "upkeep", surface: "inbox", durationMs: 0 },
    { kind: "upkeep", surface: "inbox", durationMs: 600_001 },
    { kind: "upkeep", surface: "inbox", durationMs: 1.5 },
    { kind: "entry_saved", surface: "quick_capture", durationMs: 5000 },
    { kind: "page_view", surface: "inbox" },
    { kind: "upkeep", surface: "slack", durationMs: 5000 },
    { kind: "entry_abandoned", surface: "inbox" },
  ])("rejects %j with 400 and writes no row", async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(mockDb.usageEvent.create).not.toHaveBeenCalled();
  });
});
