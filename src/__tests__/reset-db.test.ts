import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface ResetDbRouteHandlers {
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

interface DeleteManyOp {
  model: string;
  args: unknown[];
}

const { deletedModels, preservedModels, mockDb, mockRequireAuth } = vi.hoisted(() => {
  const deleted = [
    "habitLog",
    "reminder",
    "reviewItem",
    "review",
    "link",
    "tagOnItem",
    "tag",
    "item",
    "project",
    "domain",
    "financeTransaction",
    "financeAccount",
    "financeBudget",
    "userMemory",
    "pendingAction",
    "agentMessage",
    "checkIn",
    "focusSession",
    "setting",
  ] as const;

  const preserved = [
    "user",
    "apiToken",
    "calendarSyncState",
    "qrLoginToken",
    "notificationLog",
    "usageEvent",
  ] as const;

  const makeModel = (name: string) => ({
    deleteMany: vi.fn((...args: unknown[]) => ({ model: name, args })),
  });

  const db = {
    habitLog: makeModel("habitLog"),
    reminder: makeModel("reminder"),
    reviewItem: makeModel("reviewItem"),
    review: makeModel("review"),
    link: makeModel("link"),
    tagOnItem: makeModel("tagOnItem"),
    tag: makeModel("tag"),
    item: makeModel("item"),
    project: makeModel("project"),
    domain: makeModel("domain"),
    financeTransaction: makeModel("financeTransaction"),
    financeAccount: makeModel("financeAccount"),
    financeBudget: makeModel("financeBudget"),
    userMemory: makeModel("userMemory"),
    pendingAction: makeModel("pendingAction"),
    agentMessage: makeModel("agentMessage"),
    checkIn: makeModel("checkIn"),
    focusSession: makeModel("focusSession"),
    setting: makeModel("setting"),
    user: makeModel("user"),
    apiToken: makeModel("apiToken"),
    calendarSyncState: makeModel("calendarSyncState"),
    qrLoginToken: makeModel("qrLoginToken"),
    notificationLog: makeModel("notificationLog"),
    usageEvent: makeModel("usageEvent"),
    $transaction: vi.fn(),
  };

  return {
    deletedModels: deleted,
    preservedModels: preserved,
    mockDb: db,
    mockRequireAuth: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as ResetDbRoute } from "@/routes/api/reset-db";

function getResetDbPostHandler() {
  const server = ResetDbRoute.options.server as { handlers?: ResetDbRouteHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("ResetDbRoute POST handler is missing");
  return post;
}

function makeResetRequest(headers?: HeadersInit) {
  return new Request("http://localhost:3000/api/reset-db", {
    method: "POST",
    headers,
  });
}

function expectNoTableTouched() {
  expect(mockDb.$transaction).not.toHaveBeenCalled();
  for (const model of [...deletedModels, ...preservedModels]) {
    expect(mockDb[model].deleteMany).not.toHaveBeenCalled();
  }
}

describe("POST /api/reset-db", () => {
  let executedOrder: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "development");
    executedOrder = [];

    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      email: "owner@example.com",
      twoFactorVerified: true,
      via: "session",
    });

    mockDb.$transaction.mockImplementation(async (ops: unknown) => {
      if (!Array.isArray(ops)) {
        throw new Error("Expected $transaction to receive an array of deleteMany operations");
      }
      for (const op of ops as DeleteManyOp[]) {
        executedOrder.push(op.model);
      }
      return ops.map(() => ({ count: 0 }));
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 401 without auth and touches no tables", async () => {
    mockRequireAuth.mockResolvedValueOnce(null);
    const post = getResetDbPostHandler();
    const req = makeResetRequest();

    const res = await post({ request: req });
    const body = (await res.json()) as { error?: string };

    expect(res.status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized" });
    expect(mockRequireAuth).toHaveBeenCalledWith(req, { allowApiToken: true });
    expectNoTableTouched();
  });

  it("returns 403 in production and runs no deletes", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const post = getResetDbPostHandler();
    const req = makeResetRequest();

    const res = await post({ request: req });
    const body = (await res.json()) as { error?: string };

    expect(res.status).toBe(403);
    expect(body).toEqual({ error: "Database reset is disabled in production" });
    expect(mockRequireAuth).toHaveBeenCalledWith(req, { allowApiToken: true });
    expectNoTableTouched();
  });

  it("deletes all 19 user-data tables in one FK-safe transaction and preserves auth/integration tables", async () => {
    const post = getResetDbPostHandler();

    const res = await post({ request: makeResetRequest() });
    const body = (await res.json()) as { success?: boolean; message?: string };

    expect(res.status).toBe(200);
    expect(body).toEqual({ success: true, message: "All data cleared. Users preserved." });
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
    expect(executedOrder).toHaveLength(deletedModels.length);
    expect(new Set(executedOrder)).toEqual(new Set(deletedModels));

    for (const model of deletedModels) {
      expect(mockDb[model].deleteMany).toHaveBeenCalledTimes(1);
      expect(mockDb[model].deleteMany).toHaveBeenCalledWith();
    }

    const fkEdges: ReadonlyArray<
      readonly [(typeof deletedModels)[number], (typeof deletedModels)[number]]
    > = [
      ["habitLog", "item"],
      ["reminder", "item"],
      ["reviewItem", "review"],
      ["reviewItem", "item"],
      ["link", "item"],
      ["tagOnItem", "item"],
      ["tagOnItem", "tag"],
      ["item", "project"],
      ["item", "domain"],
      ["project", "domain"],
      ["financeTransaction", "financeAccount"],
    ];

    for (const [child, parent] of fkEdges) {
      expect(executedOrder.indexOf(child)).toBeLessThan(executedOrder.indexOf(parent));
    }

    for (const model of preservedModels) {
      expect(mockDb[model].deleteMany).not.toHaveBeenCalled();
    }
  });

  it("accepts API token auth and is idempotent across consecutive resets", async () => {
    mockRequireAuth.mockResolvedValue({
      userId: "api-token",
      tokenId: "tok-1",
      twoFactorVerified: true,
      via: "api-token",
    });
    const post = getResetDbPostHandler();

    const res1 = await post({
      request: makeResetRequest({ authorization: "Bearer test-token" }),
    });
    const res2 = await post({
      request: makeResetRequest({ authorization: "Bearer test-token" }),
    });

    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      success: true,
      message: "All data cleared. Users preserved.",
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      success: true,
      message: "All data cleared. Users preserved.",
    });
    expect(mockRequireAuth).toHaveBeenCalledTimes(2);
    expect(mockRequireAuth).toHaveBeenNthCalledWith(1, expect.any(Request), {
      allowApiToken: true,
    });
    expect(mockRequireAuth).toHaveBeenNthCalledWith(2, expect.any(Request), {
      allowApiToken: true,
    });
    expect(mockDb.$transaction).toHaveBeenCalledTimes(2);
    expect(executedOrder).toHaveLength(deletedModels.length * 2);
  });

  it("returns 500 when the transaction throws", async () => {
    mockDb.$transaction.mockRejectedValueOnce(new Error("foreign key constraint failed"));
    const post = getResetDbPostHandler();

    const res = await post({ request: makeResetRequest() });
    const body = (await res.json()) as { error?: string };

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: "Reset failed: foreign key constraint failed" });
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
  });
});
