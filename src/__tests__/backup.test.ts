import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface BackupRouteHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

const BACKED_UP_MODELS = [
  "domain",
  "project",
  "item",
  "link",
  "tag",
  "tagOnItem",
  "review",
  "reviewItem",
  "habitLog",
  "reminder",
  "financeAccount",
  "financeBudget",
  "financeTransaction",
  "userMemory",
  "pendingAction",
  "agentMessage",
] as const;

const EXCLUDED_MODELS = [
  "user",
  "setting",
  "apiToken",
  "calendarSyncState",
  "qrLoginToken",
  "notificationLog",
] as const;

type BackedUpModel = (typeof BACKED_UP_MODELS)[number];
type ExcludedModel = (typeof EXCLUDED_MODELS)[number];

const { mockDb, mockRequireAuth } = vi.hoisted(() => {
  const makeModel = () => ({ findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() });
  return {
    mockDb: {
      domain: makeModel(),
      project: makeModel(),
      item: makeModel(),
      link: makeModel(),
      tag: makeModel(),
      tagOnItem: makeModel(),
      review: makeModel(),
      reviewItem: makeModel(),
      habitLog: makeModel(),
      reminder: makeModel(),
      financeAccount: makeModel(),
      financeBudget: makeModel(),
      financeTransaction: makeModel(),
      userMemory: makeModel(),
      pendingAction: makeModel(),
      agentMessage: makeModel(),
      user: makeModel(),
      setting: makeModel(),
      apiToken: makeModel(),
      calendarSyncState: makeModel(),
      qrLoginToken: makeModel(),
      notificationLog: makeModel(),
      $transaction: vi.fn(),
    },
    mockRequireAuth: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import { Route as BackupRoute } from "@/routes/api/backup";

function getBackupHandlers() {
  const server = BackupRoute.options.server as { handlers?: BackupRouteHandlers } | undefined;
  const get = server?.handlers?.GET;
  const post = server?.handlers?.POST;
  if (!get || !post) throw new Error("BackupRoute GET/POST handlers are missing");
  return { GET: get, POST: post };
}

function getModelMock(name: BackedUpModel | ExcludedModel) {
  return mockDb[name];
}

function makePostRequest(body: unknown) {
  return new Request("http://localhost/api/backup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeFullDatabaseSnapshot() {
  const t0 = new Date("2026-12-01T08:00:00.000Z");
  const t1 = new Date("2026-12-02T09:30:00.000Z");
  const t2 = new Date("2026-12-03T12:15:00.000Z");

  return {
    domain: [
      {
        id: "dom-1",
        key: "finance",
        name: "Finance",
        description: "Money and budgets",
        icon: "Wallet",
        color: "#10b981",
        accent: "emerald",
        order: 3,
        createdAt: t0,
      },
    ],
    project: [
      {
        id: "proj-1",
        name: "Emergency Fund",
        description: "Save 6 months",
        color: "#3b82f6",
        icon: "Shield",
        domainId: "dom-1",
        status: "active",
        progress: 40,
        startDate: t0,
        targetDate: t2,
        completedAt: null,
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    item: [
      {
        id: "item-1",
        type: "task",
        title: "Pay electricity bill",
        content: "Monthly bill",
        domainId: "dom-1",
        projectId: "proj-1",
        status: "active",
        priority: 2,
        energy: 1,
        startDate: null,
        dueDate: t2,
        scheduledAt: t1,
        completedAt: null,
        durationMinutes: 15,
        timeBlockStart: null,
        timeBlockEnd: null,
        rescheduleCount: 0,
        lastSlipReason: null,
        recurrenceRule: null,
        externalEventId: null,
        externalCalendarId: null,
        externalEtag: null,
        metadata: JSON.stringify({ estimate: "15m" }),
        createdAt: t0,
        updatedAt: t1,
      },
      {
        id: "item-2",
        type: "habit",
        title: "Track expenses",
        content: null,
        domainId: "dom-1",
        projectId: null,
        status: "active",
        priority: 1,
        energy: 1,
        startDate: null,
        dueDate: null,
        scheduledAt: null,
        completedAt: null,
        durationMinutes: null,
        timeBlockStart: null,
        timeBlockEnd: null,
        rescheduleCount: 0,
        lastSlipReason: null,
        recurrenceRule: "daily",
        externalEventId: null,
        externalCalendarId: null,
        externalEtag: null,
        metadata: null,
        createdAt: t0,
        updatedAt: t0,
      },
    ],
    link: [
      {
        id: "link-1",
        fromId: "item-1",
        toId: "item-2",
        type: "related",
        note: "Track after paying",
        createdAt: t1,
      },
    ],
    tag: [{ id: "tag-1", name: "bills", color: "#f59e0b", createdAt: t0 }],
    tagOnItem: [{ itemId: "item-1", tagId: "tag-1" }],
    review: [
      {
        id: "rev-1",
        type: "daily",
        date: t1,
        status: "completed",
        weekStart: null,
        weekEnd: null,
        wins: "Cleared bills",
        challenges: null,
        learnings: "Automate utilities",
        priorities: JSON.stringify(["Stay under budget"]),
        gratitude: "Steady income",
        mood: 4,
        energy: 4,
        notes: null,
        createdAt: t1,
        updatedAt: t1,
      },
    ],
    reviewItem: [{ reviewId: "rev-1", itemId: "item-1", note: "Paid on time" }],
    habitLog: [
      { id: "hlog-1", itemId: "item-2", date: t1, value: 1, note: "Logged dinner", createdAt: t1 },
    ],
    reminder: [
      {
        id: "rem-1",
        itemId: "item-1",
        remindAt: t2,
        type: "notification",
        channel: "slack",
        sent: false,
        sentAt: null,
        createdAt: t0,
      },
    ],
    financeAccount: [
      {
        id: "acc-1",
        name: "Main Checking",
        type: "bank",
        balance: new Prisma.Decimal("15250000.50"),
        currency: "VND",
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    financeBudget: [
      {
        id: "bud-1",
        month: "2026-12",
        category: "Utilities",
        limitAmount: new Prisma.Decimal("2000000.00"),
        currency: "VND",
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    financeTransaction: [
      {
        id: "tx-1",
        kind: "expense",
        amount: new Prisma.Decimal("450000.25"),
        currency: "VND",
        category: "Utilities",
        note: "EVN December",
        occurredAt: t1,
        accountId: "acc-1",
        projectId: "proj-1",
        recurringRule: "monthly",
        createdAt: t1,
        updatedAt: t1,
      },
    ],
    userMemory: [
      {
        id: "mem-1",
        category: "preference",
        key: "preferred_currency",
        value: "VND",
        confidence: 0.95,
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    pendingAction: [
      {
        id: "pa-1",
        source: "slack",
        channelRef: { channelId: "C123", threadTs: "1734000000.123" },
        actionType: "log_expense",
        summary: "Log 50k coffee",
        payload: { amount: 50000, category: "Coffee" },
        status: "pending",
        expiresAt: t2,
        resolvedAt: null,
        resolvedBy: null,
        error: null,
        createdAt: t1,
        updatedAt: t1,
      },
      {
        id: "pa-2",
        source: "web",
        channelRef: null,
        actionType: "set_budget",
        summary: "Set dining budget",
        payload: { month: "2026-12", category: "Dining", limitAmount: 3000000 },
        status: "approved",
        expiresAt: null,
        resolvedAt: t2,
        resolvedBy: "owner",
        error: null,
        createdAt: t0,
        updatedAt: t2,
      },
    ],
    agentMessage: [
      {
        id: "msg-1",
        channel: "web",
        threadId: "thread-1",
        role: "assistant",
        content: "Logged your coffee expense.",
        toolCalls: [{ name: "logFinanceTransaction", summary: "50,000 VND" }],
        createdAt: t1,
      },
      {
        id: "msg-2",
        channel: "web",
        threadId: "thread-1",
        role: "user",
        content: "Thanks!",
        toolCalls: null,
        createdAt: t2,
      },
    ],
  };
}

function seedFindManyFromSnapshot(snapshot: ReturnType<typeof makeFullDatabaseSnapshot>) {
  for (const model of BACKED_UP_MODELS) {
    getModelMock(model).findMany.mockResolvedValue(snapshot[model]);
  }
}

describe("/api/backup v2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "api-token" });
    mockDb.$transaction.mockImplementation(async (cb: (tx: typeof mockDb) => Promise<unknown>) =>
      cb(mockDb),
    );
    for (const model of BACKED_UP_MODELS) {
      const m = getModelMock(model);
      m.findMany.mockResolvedValue([]);
      m.deleteMany.mockResolvedValue({ count: 0 });
      m.createMany.mockResolvedValue({ count: 0 });
    }
  });

  it("returns 401 when unauthenticated and passes allowApiToken to requireAuth", async () => {
    const { GET, POST } = getBackupHandlers();
    mockRequireAuth.mockResolvedValue(null);

    const getReq = new Request("http://localhost/api/backup", { method: "GET" });
    const getRes = await GET({ request: getReq });
    expect(getRes.status).toBe(401);
    expect(await getRes.json()).toEqual({ error: "Unauthorized" });
    expect(mockRequireAuth).toHaveBeenCalledWith(getReq, { allowApiToken: true });
    expect(mockDb.domain.findMany).not.toHaveBeenCalled();

    const postReq = makePostRequest({ version: 2 });
    const postRes = await POST({ request: postReq });
    expect(postRes.status).toBe(401);
    expect(await postRes.json()).toEqual({ error: "Unauthorized" });
    expect(mockRequireAuth).toHaveBeenCalledWith(postReq, { allowApiToken: true });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });

  it("GET exports version 2 with all 16 user-data models and never queries or exposes excluded tables", async () => {
    const { GET } = getBackupHandlers();
    seedFindManyFromSnapshot(makeFullDatabaseSnapshot());

    const res = await GET({ request: new Request("http://localhost/api/backup") });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;

    expect(body.version).toBe(2);
    expect(typeof body.exportedAt).toBe("string");
    expect(Number.isNaN(Date.parse(body.exportedAt as string))).toBe(false);
    expect(mockDb.item.findMany).toHaveBeenCalledTimes(1);
    expect(mockDb.item.findMany).toHaveBeenCalledWith();

    for (const key of [
      "domains",
      "projects",
      "items",
      "links",
      "tags",
      "tagOnItems",
      "habitLogs",
      "reviews",
      "reviewItems",
      "reminders",
      "financeAccounts",
      "financeBudgets",
      "financeTransactions",
      "userMemories",
      "pendingActions",
      "agentMessages",
    ]) {
      expect(Array.isArray(body[key])).toBe(true);
    }

    for (const forbidden of [
      "users",
      "settings",
      "apiTokens",
      "calendarSyncStates",
      "qrLoginTokens",
      "notificationLogs",
    ]) {
      expect(body[forbidden]).toBeUndefined();
    }
    for (const excluded of EXCLUDED_MODELS) {
      const m = getModelMock(excluded);
      expect(m.findMany).not.toHaveBeenCalled();
      expect(m.deleteMany).not.toHaveBeenCalled();
      expect(m.createMany).not.toHaveBeenCalled();
    }
  });

  it("round-trips GET output through JSON serialization into POST restore and is idempotent across two restores", async () => {
    const { GET, POST } = getBackupHandlers();
    seedFindManyFromSnapshot(makeFullDatabaseSnapshot());

    const getRes = await GET({ request: new Request("http://localhost/api/backup") });
    expect(getRes.status).toBe(200);
    const exportedJson = JSON.parse(JSON.stringify(await getRes.json())) as Record<string, unknown>;

    const postRes1 = await POST({ request: makePostRequest(exportedJson) });
    expect(postRes1.status).toBe(200);
    expect(await postRes1.json()).toEqual({
      success: true,
      message: "Backup restored successfully",
    });

    const captureCreateManyCalls = () =>
      Object.fromEntries(
        BACKED_UP_MODELS.map((model) => {
          const calls = getModelMock(model).createMany.mock.calls;
          expect(calls).toHaveLength(1);
          return [model, calls[0][0]];
        }),
      );

    const firstRun = captureCreateManyCalls();
    expect(firstRun.financeAccount).toEqual({
      data: [expect.objectContaining({ id: "acc-1", balance: "15250000.5", currency: "VND" })],
    });
    expect(firstRun.financeBudget).toEqual({
      data: [expect.objectContaining({ id: "bud-1", limitAmount: "2000000" })],
    });
    expect(firstRun.financeTransaction).toEqual({
      data: [
        expect.objectContaining({
          id: "tx-1",
          amount: "450000.25",
          accountId: "acc-1",
          projectId: "proj-1",
        }),
      ],
    });
    expect(firstRun.tagOnItem).toEqual({ data: [{ itemId: "item-1", tagId: "tag-1" }] });
    expect(firstRun.reviewItem).toEqual({
      data: [{ reviewId: "rev-1", itemId: "item-1", note: "Paid on time" }],
    });
    expect(firstRun.reminder).toEqual({
      data: [expect.objectContaining({ id: "rem-1", itemId: "item-1", sent: false })],
    });
    expect(firstRun.userMemory).toEqual({
      data: [
        expect.objectContaining({
          id: "mem-1",
          key: "preferred_currency",
          value: "VND",
          confidence: 0.95,
        }),
      ],
    });
    expect(firstRun.pendingAction).toEqual({
      data: [
        expect.objectContaining({
          id: "pa-1",
          channelRef: { channelId: "C123", threadTs: "1734000000.123" },
          payload: { amount: 50000, category: "Coffee" },
        }),
        expect.objectContaining({
          id: "pa-2",
          channelRef: Prisma.DbNull,
          payload: { month: "2026-12", category: "Dining", limitAmount: 3000000 },
        }),
      ],
    });
    expect(firstRun.agentMessage).toEqual({
      data: [
        expect.objectContaining({
          id: "msg-1",
          toolCalls: [{ name: "logFinanceTransaction", summary: "50,000 VND" }],
        }),
        expect.objectContaining({ id: "msg-2", toolCalls: Prisma.DbNull }),
      ],
    });

    for (const excluded of EXCLUDED_MODELS) {
      const m = getModelMock(excluded);
      expect(m.deleteMany).not.toHaveBeenCalled();
      expect(m.createMany).not.toHaveBeenCalled();
    }

    for (const model of BACKED_UP_MODELS) {
      getModelMock(model).deleteMany.mockClear();
      getModelMock(model).createMany.mockClear();
    }
    const postRes2 = await POST({ request: makePostRequest(exportedJson) });
    expect(postRes2.status).toBe(200);
    expect(captureCreateManyCalls()).toEqual(firstRun);
  });

  it("executes deletes before creates and respects every foreign-key dependency order", async () => {
    const { GET, POST } = getBackupHandlers();
    seedFindManyFromSnapshot(makeFullDatabaseSnapshot());
    const exportedJson = await (
      await GET({ request: new Request("http://localhost/api/backup") })
    ).json();

    const ops: string[] = [];
    for (const model of BACKED_UP_MODELS) {
      getModelMock(model).deleteMany.mockImplementation(async () => {
        ops.push(`${model}.deleteMany`);
        return { count: 1 };
      });
      getModelMock(model).createMany.mockImplementation(async () => {
        ops.push(`${model}.createMany`);
        return { count: 1 };
      });
    }

    const res = await POST({ request: makePostRequest(exportedJson) });
    expect(res.status).toBe(200);

    const lastDeleteIdx = ops.findLastIndex((op) => op.endsWith(".deleteMany"));
    const firstCreateIdx = ops.findIndex((op) => op.endsWith(".createMany"));
    expect(lastDeleteIdx).toBeGreaterThan(-1);
    expect(firstCreateIdx).toBeGreaterThan(lastDeleteIdx);

    expect(ops.indexOf("financeTransaction.deleteMany")).toBeLessThan(
      ops.indexOf("financeAccount.deleteMany"),
    );
    expect(ops.indexOf("habitLog.deleteMany")).toBeLessThan(ops.indexOf("item.deleteMany"));
    expect(ops.indexOf("reviewItem.deleteMany")).toBeLessThan(ops.indexOf("review.deleteMany"));
    expect(ops.indexOf("link.deleteMany")).toBeLessThan(ops.indexOf("item.deleteMany"));
    expect(ops.indexOf("tagOnItem.deleteMany")).toBeLessThan(ops.indexOf("item.deleteMany"));
    expect(ops.indexOf("item.deleteMany")).toBeLessThan(ops.indexOf("project.deleteMany"));
    expect(ops.indexOf("project.deleteMany")).toBeLessThan(ops.indexOf("domain.deleteMany"));

    expect(ops.indexOf("domain.createMany")).toBeLessThan(ops.indexOf("project.createMany"));
    expect(ops.indexOf("project.createMany")).toBeLessThan(ops.indexOf("item.createMany"));
    expect(ops.indexOf("item.createMany")).toBeLessThan(ops.indexOf("link.createMany"));
    expect(ops.indexOf("item.createMany")).toBeLessThan(ops.indexOf("habitLog.createMany"));
    expect(ops.indexOf("item.createMany")).toBeLessThan(ops.indexOf("reminder.createMany"));
    expect(ops.indexOf("item.createMany")).toBeLessThan(ops.indexOf("tagOnItem.createMany"));
    expect(ops.indexOf("tag.createMany")).toBeLessThan(ops.indexOf("tagOnItem.createMany"));
    expect(ops.indexOf("item.createMany")).toBeLessThan(ops.indexOf("reviewItem.createMany"));
    expect(ops.indexOf("review.createMany")).toBeLessThan(ops.indexOf("reviewItem.createMany"));
    expect(ops.indexOf("financeAccount.createMany")).toBeLessThan(
      ops.indexOf("financeTransaction.createMany"),
    );
  });

  it("restores a v1 backup without deleting Finance*, UserMemory, PendingAction, or AgentMessage and strips legacy item.tags", async () => {
    const { POST } = getBackupHandlers();
    const res = await POST({
      request: makePostRequest({
        version: 1,
        exportedAt: "2026-12-01T00:00:00.000Z",
        domains: [{ id: "dom-1", key: "life", name: "Life" }],
        tags: [{ id: "tag-1", name: "health" }],
        projects: [{ id: "proj-1", name: "Wellness", domainId: "dom-1" }],
        items: [
          {
            id: "item-1",
            type: "habit",
            title: "Run",
            domainId: "dom-1",
            projectId: "proj-1",
            tags: [{ itemId: "item-1", tagId: "tag-1", tag: { id: "tag-1", name: "health" } }],
          },
        ],
        links: [],
        reviews: [],
        habitLogs: [{ id: "hlog-1", itemId: "item-1", date: "2026-12-01T00:00:00.000Z", value: 1 }],
      }),
    });
    expect(res.status).toBe(200);

    expect(mockDb.item.createMany).toHaveBeenCalledWith({
      data: [{ id: "item-1", type: "habit", title: "Run", domainId: "dom-1", projectId: "proj-1" }],
    });

    for (const preserved of [
      "financeAccount",
      "financeBudget",
      "financeTransaction",
      "userMemory",
      "pendingAction",
      "agentMessage",
    ] as const) {
      expect(getModelMock(preserved).deleteMany).not.toHaveBeenCalled();
      expect(getModelMock(preserved).createMany).not.toHaveBeenCalled();
    }
  });

  it("replaces a present empty new section while leaving absent new sections untouched", async () => {
    const { POST } = getBackupHandlers();
    const res = await POST({
      request: makePostRequest({
        version: 2,
        financeAccounts: [],
        userMemories: [{ id: "mem-9", category: "fact", key: "tz", value: "Asia/Ho_Chi_Minh" }],
      }),
    });
    expect(res.status).toBe(200);

    expect(mockDb.financeAccount.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockDb.financeAccount.createMany).not.toHaveBeenCalled();
    expect(mockDb.userMemory.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockDb.userMemory.createMany).toHaveBeenCalledWith({
      data: [{ id: "mem-9", category: "fact", key: "tz", value: "Asia/Ho_Chi_Minh" }],
    });

    for (const absent of [
      "financeTransaction",
      "financeBudget",
      "pendingAction",
      "agentMessage",
    ] as const) {
      expect(getModelMock(absent).deleteMany).not.toHaveBeenCalled();
      expect(getModelMock(absent).createMany).not.toHaveBeenCalled();
    }
  });

  it("maps null and omitted Json fields to Prisma.DbNull / Prisma.JsonNull / undefined", async () => {
    const { POST } = getBackupHandlers();
    const res = await POST({
      request: makePostRequest({
        version: 2,
        pendingActions: [
          {
            id: "pa-null-ref",
            source: "web",
            channelRef: null,
            actionType: "noop",
            summary: "Null channelRef and null payload",
            payload: null,
          },
          {
            id: "pa-omitted-ref",
            source: "web",
            actionType: "noop",
            summary: "Omitted channelRef",
            payload: { ok: true },
          },
        ],
        agentMessages: [
          {
            id: "msg-null-tools",
            channel: "web",
            threadId: "t-1",
            role: "user",
            content: "Hi",
            toolCalls: null,
          },
          {
            id: "msg-omitted-tools",
            channel: "web",
            threadId: "t-1",
            role: "assistant",
            content: "Hello",
          },
        ],
      }),
    });
    expect(res.status).toBe(200);

    expect(mockDb.pendingAction.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: "pa-null-ref",
          source: "web",
          channelRef: Prisma.DbNull,
          actionType: "noop",
          summary: "Null channelRef and null payload",
          payload: Prisma.JsonNull,
        },
        {
          id: "pa-omitted-ref",
          source: "web",
          channelRef: undefined,
          actionType: "noop",
          summary: "Omitted channelRef",
          payload: { ok: true },
        },
      ],
    });
    expect(mockDb.agentMessage.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: "msg-null-tools",
          channel: "web",
          threadId: "t-1",
          role: "user",
          content: "Hi",
          toolCalls: Prisma.DbNull,
        },
        {
          id: "msg-omitted-tools",
          channel: "web",
          threadId: "t-1",
          role: "assistant",
          content: "Hello",
          toolCalls: undefined,
        },
      ],
    });
  });

  it("returns 400 for invalid backup payloads and 500 when the transaction throws", async () => {
    const { POST } = getBackupHandlers();

    for (const payload of [
      {},
      { version: 0 },
      { version: 2, financeTransactions: [{ id: "tx-bad", kind: "expense" }] },
    ]) {
      const res = await POST({ request: makePostRequest(payload) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid backup file" });
    }
    expect(mockDb.$transaction).not.toHaveBeenCalled();

    mockDb.$transaction.mockRejectedValueOnce(new Error("FK violation"));
    const failRes = await POST({ request: makePostRequest({ version: 2 }) });
    expect(failRes.status).toBe(500);
    expect(await failRes.json()).toEqual({ error: "Restore failed: FK violation" });
  });
});
