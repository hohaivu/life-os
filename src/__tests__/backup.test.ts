import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { backupPayloadSchema } from "@/lib/backup-schema";
import {
  BACKED_UP_MODELS,
  EXCLUDED_MODELS,
  makeFullDatabaseSnapshot,
  makePostRequest,
  type BackedUpModel,
  type BackupRouteHandlers,
  type ExcludedModel,
} from "./helpers/backup-fixtures";

const { mockDb, mockRequireAuth } = vi.hoisted(() => {
  const makeModel = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
  });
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
      checkIn: makeModel(),
      focusSession: makeModel(),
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
      m.findFirst.mockResolvedValue(null);
      m.deleteMany.mockResolvedValue({ count: 0 });
      m.createMany.mockResolvedValue({ count: 0 });
      m.update.mockResolvedValue({});
    }
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it("GET exports version 2 with all 18 user-data models and never queries or exposes excluded tables", async () => {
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
      "checkIns",
      "focusSessions",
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
      "usageEvents",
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

  it("round-trips GET output through JSON serialization into POST restore and is idempotent across two restores at different times", async () => {
    const { GET, POST } = getBackupHandlers();
    seedFindManyFromSnapshot(makeFullDatabaseSnapshot());

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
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
      data: [
        expect.objectContaining({
          id: "bud-1",
          limitAmount: "2000000",
          envelopeType: "seasonal",
          carryoverAmount: "-150000.5",
        }),
      ],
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
    expect(firstRun.habitLog).toEqual({
      data: [expect.objectContaining({ id: "hlog-1", level: "minimum" })],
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
    expect(firstRun.checkIn).toEqual({
      data: makeFullDatabaseSnapshot().checkIn.map((row) => ({
        ...row,
        createdAt: (row.createdAt as Date).toISOString(),
      })),
    });
    expect(firstRun.focusSession).toEqual({
      data: makeFullDatabaseSnapshot().focusSession.map((row) => ({
        ...row,
        startedAt: row.startedAt.toISOString(),
        endedAt: row.endedAt?.toISOString() ?? null,
      })),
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
    vi.setSystemTime(new Date("2027-06-01T15:30:00.000Z"));
    const postRes2 = await POST({ request: makePostRequest(exportedJson) });
    expect(postRes2.status).toBe(200);
    expect(captureCreateManyCalls()).toEqual(firstRun);
  });

  it("restores a pre-level backup without a level key so the DB default applies, and rejects unknown levels", async () => {
    const { GET, POST } = getBackupHandlers();
    seedFindManyFromSnapshot(makeFullDatabaseSnapshot());
    const getRes = await GET({ request: new Request("http://localhost/api/backup") });
    const exported = JSON.parse(JSON.stringify(await getRes.json())) as {
      habitLogs: Array<Record<string, unknown>>;
    };

    delete exported.habitLogs[0]!.level;
    const legacyRes = await POST({ request: makePostRequest(exported) });
    expect(legacyRes.status).toBe(200);
    const restored = mockDb.habitLog.createMany.mock.calls[0][0].data[0];
    expect(restored.id).toBe("hlog-1");
    expect(restored).not.toHaveProperty("level");

    exported.habitLogs[0]!.level = "partial";
    const badRes = await POST({ request: makePostRequest(exported) });
    expect(badRes.status).toBe(400);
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

  it("round-trips GET to POST for stored empty-string UserMemory category/key and FinanceTransaction category without normalizing", async () => {
    const { GET, POST } = getBackupHandlers();
    const t0 = new Date("2026-12-01T08:00:00.000Z");
    mockDb.userMemory.findMany.mockResolvedValue([
      {
        id: "mem-empty",
        category: "",
        key: "",
        value: "persisted via whitespace trim in saveUserMemory",
        confidence: 1,
        createdAt: t0,
        updatedAt: t0,
      },
    ]);
    mockDb.financeTransaction.findMany.mockResolvedValue([
      {
        id: "tx-empty",
        kind: "expense",
        amount: new Prisma.Decimal("25000"),
        currency: "VND",
        category: "",
        note: null,
        occurredAt: t0,
        accountId: null,
        projectId: null,
        recurringRule: null,
        createdAt: t0,
        updatedAt: t0,
      },
    ]);

    const getRes = await GET({ request: new Request("http://localhost/api/backup") });
    expect(getRes.status).toBe(200);
    const exportedJson = JSON.parse(JSON.stringify(await getRes.json())) as Record<string, unknown>;

    const clientParsed = backupPayloadSchema.safeParse(exportedJson);
    expect(clientParsed.success).toBe(true);

    const postRes = await POST({ request: makePostRequest(exportedJson) });
    expect(postRes.status).toBe(200);

    expect(mockDb.userMemory.createMany).toHaveBeenCalledWith({
      data: [
        {
          id: "mem-empty",
          category: "",
          key: "",
          value: "persisted via whitespace trim in saveUserMemory",
          confidence: 1,
          createdAt: t0.toISOString(),
          updatedAt: t0.toISOString(),
        },
      ],
    });
    expect(mockDb.financeTransaction.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          id: "tx-empty",
          category: "",
        }),
      ],
    });
  });

  it("maps null and omitted Json fields to Prisma.DbNull / Prisma.JsonNull / undefined", async () => {
    const { POST } = getBackupHandlers();
    const ts = "2026-12-01T08:00:00.000Z";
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
            createdAt: ts,
            updatedAt: ts,
          },
          {
            id: "pa-omitted-ref",
            source: "web",
            actionType: "noop",
            summary: "Omitted channelRef",
            payload: { ok: true },
            createdAt: ts,
            updatedAt: ts,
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
            createdAt: ts,
          },
          {
            id: "msg-omitted-tools",
            channel: "web",
            threadId: "t-1",
            role: "assistant",
            content: "Hello",
            createdAt: ts,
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
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: "pa-omitted-ref",
          source: "web",
          channelRef: undefined,
          actionType: "noop",
          summary: "Omitted channelRef",
          payload: { ok: true },
          createdAt: ts,
          updatedAt: ts,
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
          createdAt: ts,
        },
        {
          id: "msg-omitted-tools",
          channel: "web",
          threadId: "t-1",
          role: "assistant",
          content: "Hello",
          toolCalls: undefined,
          createdAt: ts,
        },
      ],
    });
  });

  it("returns 400 when v2 rows omit timestamps or fail validation, and 500 when the transaction throws", async () => {
    const { POST } = getBackupHandlers();

    for (const payload of [
      {},
      { version: 0 },
      { version: 2, financeTransactions: [{ id: "tx-bad", kind: "expense" }] },
      { version: 2, userMemories: [{ id: "mem-9", category: "fact", key: "tz", value: "UTC" }] },
      { version: 2, items: [{ id: "item-9", type: "task", title: "Missing timestamps" }] },
      {
        version: 2,
        userMemories: [
          {
            id: "mem-bad-date",
            category: "fact",
            key: "tz",
            value: "UTC",
            createdAt: "not-a-date",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      },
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
