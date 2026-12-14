import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    user: { findFirst: vi.fn() },
    setting: { findUnique: vi.fn() },
    domain: { findUnique: vi.fn(), findMany: vi.fn() },
    item: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    project: { findMany: vi.fn() },
    habitLog: { deleteMany: vi.fn(), create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    agentMessage: { findMany: vi.fn() },
    financeTransaction: { findMany: vi.fn(), create: vi.fn() },
    financeBudget: { findMany: vi.fn() },
    financeAccount: { findMany: vi.fn() },
    pendingAction: { findMany: vi.fn() },
    checkIn: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import {
  declareBacklogBankruptcyOutputSchema,
  logFrictionlessOutputSchema,
  suggestNextTaskOutputSchema,
  triageChaosOutputSchema,
} from "@/lib/ai/output-schemas/core";
import { MCP_TOOL_ANNOTATIONS, type McpToolName } from "@/lib/mcp/tool-meta";
import { POST } from "@/routes/api/mcp";

const T0 = new Date("2026-12-01T02:00:00.000Z");
const T1 = new Date("2026-12-10T03:00:00.000Z");
const LIFE = { id: "dom-life", key: "life", name: "Life" };

// A full Prisma Item row with DOMAIN_PROJECT_INCLUDE relations.
function itemRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "item-1",
    type: "task",
    title: "Call the bank",
    content: null,
    domainId: LIFE.id,
    domain: LIFE,
    projectId: null,
    project: null,
    status: "active",
    commitment: "commit",
    hardDeadline: false,
    promisedTo: null,
    priority: 2,
    energy: 1,
    startDate: null,
    dueDate: T1,
    scheduledAt: null,
    completedAt: null,
    durationMinutes: 30,
    timeBlockStart: null,
    timeBlockEnd: null,
    rescheduleCount: 0,
    lastSlipReason: null,
    recurrenceRule: null,
    externalEventId: null,
    externalCalendarId: null,
    externalEtag: null,
    metadata: null,
    createdAt: T0,
    updatedAt: T1,
    ...overrides,
  };
}

const ACCOUNT_ROW = {
  id: "acc-1",
  name: "Vietcombank",
  type: "bank",
  balance: 12_000_000,
  currency: "VND",
  balanceAsOf: T0,
  createdAt: T0,
  updatedAt: T0,
};

async function rpc(id: number, method: string, params: Record<string, unknown>) {
  const res = await POST(
    new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer lifeos_test_token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()).result;
}

type ListedTool = {
  name: McpToolName;
  outputSchema?: { type?: string };
  annotations?: unknown;
};

function authAs(scope: "full" | "read") {
  mockRequireAuth.mockResolvedValue({
    userId: "api-token",
    tokenId: "tok-out-1",
    twoFactorVerified: true,
    via: "api-token",
    scope,
  });
}

describe("MCP output schemas and structuredContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authAs("full");
    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
    mockDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
        paydayDayOfMonth: 25,
        essentialsPerDay: 100_000,
        minimumBuffer: 500_000,
      }),
    });
    mockDb.domain.findUnique.mockResolvedValue({ id: LIFE.id });
  });

  it("lists 37 tools, each with an object outputSchema and its annotations", async () => {
    const { tools } = (await rpc(1, "tools/list", {})) as { tools: ListedTool[] };

    expect(tools).toHaveLength(37);
    for (const t of tools) {
      expect(t.outputSchema?.type, t.name).toBe("object");
      expect(t.annotations, t.name).toEqual(MCP_TOOL_ANNOTATIONS[t.name]);
    }
  });

  it("lists exactly the 9 read-only tools, with output schemas, for a read token", async () => {
    authAs("read");
    const { tools } = (await rpc(2, "tools/list", {})) as { tools: ListedTool[] };

    expect(tools.map((t) => t.name).sort()).toEqual([
      "findFinanceTransactions",
      "getFinanceSummary",
      "getSafeToSpend",
      "getTodayContext",
      "listGoalsAndProjects",
      "listPendingActions",
      "recallLearning",
      "searchItems",
      "suggestNextTask",
    ]);
    for (const t of tools) expect(t.outputSchema?.type, t.name).toBe("object");
  });

  const cases: Array<{ name: McpToolName; args: Record<string, unknown>; arrange: () => void }> = [
    {
      name: "searchItems",
      args: { query: "bank" },
      arrange: () => {
        mockDb.item.findMany.mockResolvedValue([itemRow()]);
        mockDb.project.findMany.mockResolvedValue([
          { id: "proj-1", name: "Bank paperwork", status: "active", progress: 40, domain: LIFE },
        ]);
      },
    },
    {
      name: "toggleHabit",
      args: { itemId: "habit-1", date: "2026-12-10" },
      arrange: () => {
        mockDb.habitLog.deleteMany.mockResolvedValue({ count: 0 });
        mockDb.habitLog.create.mockResolvedValue({
          id: "log-1",
          itemId: "habit-1",
          date: T1,
          value: 1,
          note: null,
          level: "normal",
          createdAt: T1,
        });
        // First read: the day has no log yet, so toggle creates one.
        mockDb.habitLog.findMany.mockResolvedValueOnce([]);
        mockDb.habitLog.findMany.mockResolvedValue([{ id: "log-1", itemId: "habit-1", date: T1 }]);
      },
    },
    {
      name: "logPractice",
      args: { itemId: "habit-1" },
      arrange: () => {
        mockDb.item.findFirst.mockResolvedValue({ id: "habit-1", title: "Piano" });
        mockDb.habitLog.findMany.mockResolvedValue([{ date: T1, note: "Scales, fixed tempo" }]);
      },
    },
    {
      name: "recallLearning",
      args: { topic: "rust" },
      arrange: () =>
        mockDb.item.findMany.mockResolvedValue([
          { id: "note-1", title: "Rust ownership", type: "note", content: "Borrow rules" },
        ]),
    },
    {
      name: "manageTask",
      args: { action: "get", taskId: "item-1" },
      arrange: () => mockDb.item.findUnique.mockResolvedValue(itemRow()),
    },
    {
      name: "manageTask",
      args: { action: "create", title: "Call the bank", priority: 2 },
      arrange: () => mockDb.item.create.mockResolvedValue(itemRow()),
    },
    {
      name: "findFinanceTransactions",
      args: { query: "food" },
      arrange: () =>
        mockDb.financeTransaction.findMany.mockResolvedValue([
          {
            id: "tx-1",
            kind: "expense",
            amount: 150_000,
            currency: "VND",
            category: "Food",
            note: "Lunch",
            occurredAt: T1,
          },
        ]),
    },
    {
      name: "getSafeToSpend",
      args: { purchaseAmount: 200_000 },
      arrange: () => {
        mockDb.financeAccount.findMany.mockResolvedValue([ACCOUNT_ROW]);
        mockDb.item.findMany.mockResolvedValue([]);
        mockDb.financeTransaction.findMany.mockResolvedValue([
          { kind: "expense", amount: 150_000, currency: "VND", occurredAt: T1 },
        ]);
      },
    },
    {
      name: "getFinanceSummary",
      args: { month: "2026-12" },
      arrange: () => {
        mockDb.financeTransaction.findMany.mockResolvedValue([
          {
            id: "tx-1",
            kind: "expense",
            amount: 150_000,
            currency: "VND",
            category: "Food",
            note: "Lunch",
            occurredAt: T1,
            accountId: ACCOUNT_ROW.id,
            account: { id: ACCOUNT_ROW.id, name: "Vietcombank", type: "bank", currency: "VND" },
            projectId: null,
            recurringRule: null,
            createdAt: T1,
            updatedAt: T1,
          },
        ]);
        mockDb.financeBudget.findMany.mockResolvedValue([
          {
            id: "bud-1",
            month: "2026-12",
            category: "Food",
            limitAmount: 1_000_000,
            currency: "VND",
          },
        ]);
        mockDb.item.findMany.mockResolvedValue([]);
        mockDb.financeAccount.findMany.mockResolvedValue([ACCOUNT_ROW]);
      },
    },
    {
      name: "listPendingActions",
      args: { status: "pending" },
      arrange: () =>
        mockDb.pendingAction.findMany.mockResolvedValue([
          {
            id: "pa-1",
            source: "mcp",
            channelRef: { tokenId: "tok-out-1" },
            actionType: "budget_update",
            summary: "Set Food budget",
            payload: { month: "2026-12", category: "Food", limitAmount: 5_000_000 },
            status: "pending",
            expiresAt: T1,
            resolvedAt: null,
            resolvedBy: null,
            error: null,
            createdAt: T0,
            updatedAt: T0,
          },
        ]),
    },
    {
      name: "listGoalsAndProjects",
      args: { domainKey: "life" },
      arrange: () => {
        mockDb.project.findMany.mockResolvedValue([
          {
            id: "proj-1",
            name: "Bank paperwork",
            description: null,
            color: "#71717a",
            icon: null,
            domainId: LIFE.id,
            domain: LIFE,
            status: "active",
            progress: 40,
            startDate: null,
            targetDate: T1,
            completedAt: null,
            createdAt: T0,
            updatedAt: T1,
            _count: { items: 3 },
          },
        ]);
        mockDb.item.findMany.mockResolvedValue([itemRow({ id: "goal-1", type: "goal" })]);
      },
    },
  ];

  it.each(cases)(
    "returns structuredContent equal to the text for $name $args.action",
    async (c) => {
      c.arrange();
      const result = await rpc(10, "tools/call", { name: c.name, arguments: c.args });

      expect(result.isError, result.content[0].text).not.toBe(true);
      expect(result.structuredContent).toBeDefined();
      expect(result.structuredContent).toEqual(JSON.parse(result.content[0].text));
    },
  );

  it("returns suggestNextTask with calendar fields matching its outputSchema", async () => {
    const eventStart = new Date(Date.now() + 20 * 60_000 + 30_000);
    mockDb.item.findMany.mockImplementation(async (args: { where: { type: string } }) =>
      args.where.type === "event"
        ? [{ id: "ev-1", title: "Họp nhóm", timeBlockStart: eventStart, timeBlockEnd: null }]
        : [
            {
              id: "task-1",
              title: "Call the bank",
              dueDate: T1,
              priority: 2,
              energy: 2,
              durationMinutes: 30,
              rescheduleCount: 0,
              commitment: "commit",
              hardDeadline: false,
              promisedTo: null,
              domain: LIFE,
            },
          ],
    );
    const result = await rpc(30, "tools/call", { name: "suggestNextTask", arguments: {} });

    expect(result.isError, result.content[0].text).not.toBe(true);
    const parsed = suggestNextTaskOutputSchema.parse(result.structuredContent);
    expect(result.structuredContent).toEqual(JSON.parse(result.content[0].text));
    expect(parsed.freeMinutes).toBe(20);
    expect(parsed.nextEvent).toEqual({
      id: "ev-1",
      title: "Họp nhóm",
      startsAt: eventStart.toISOString(),
    });
    expect(parsed.intensity).toBe("light");
  });

  it("returns a declareBacklogBankruptcy preview matching its outputSchema", async () => {
    mockDb.item.findMany.mockResolvedValue([
      itemRow({ id: "idle", dueDate: null, updatedAt: new Date(Date.now() - 30 * 86_400_000) }),
      itemRow({ id: "kept", hardDeadline: true, dueDate: new Date(Date.now() - 2 * 86_400_000) }),
    ]);
    mockDb.pendingAction.findMany.mockResolvedValue([]);
    mockDb.habitLog.findMany.mockResolvedValue([]);
    mockDb.agentMessage.findMany.mockResolvedValue([]);
    mockDb.checkIn.findMany.mockResolvedValue([]);

    const result = await rpc(31, "tools/call", {
      name: "declareBacklogBankruptcy",
      arguments: { action: "preview", idleDays: 21 },
    });

    expect(result.isError, result.content[0].text).not.toBe(true);
    const parsed = declareBacklogBankruptcyOutputSchema.parse(result.structuredContent);
    expect(result.structuredContent).toEqual(JSON.parse(result.content[0].text));
    expect(parsed).toMatchObject({ action: "preview", idleDays: 21 });
    if (parsed.action !== "preview") throw new Error("expected preview");
    expect(parsed.snooze.map((t) => t.id)).toEqual(["idle"]);
    expect(parsed.keep.map((t) => t.id)).toEqual(["kept"]);
  });

  it.each([6, 91, 14.5])("rejects declareBacklogBankruptcy idleDays %s", async (idleDays) => {
    const result = await rpc(32, "tools/call", {
      name: "declareBacklogBankruptcy",
      arguments: { action: "preview", idleDays },
    });

    expect(result.isError).toBe(true);
    expect(mockDb.item.findMany).not.toHaveBeenCalled();
  });

  it("returns a triageChaos result matching its outputSchema", async () => {
    mockDb.$transaction.mockImplementation(async (fn: (tx: typeof mockDb) => unknown) =>
      fn(mockDb),
    );
    mockDb.item.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      itemRow({ id: `item-${String(data.type)}`, ...data }),
    );
    mockDb.financeTransaction.create.mockResolvedValue({ id: "tx-1" });

    const result = await rpc(33, "tools/call", {
      name: "triageChaos",
      arguments: {
        entries: [
          { kind: "expense", text: "cf", amount: "45k" },
          { kind: "expense", text: "cf 45k" },
          { kind: "task", text: "gọi mẹ" },
        ],
      },
    });

    expect(result.isError, result.content[0].text).not.toBe(true);
    const parsed = triageChaosOutputSchema.parse(result.structuredContent);
    expect(result.structuredContent).toEqual(JSON.parse(result.content[0].text));
    expect(parsed.transactions).toEqual([
      { id: "tx-1", amount: 45_000, currency: "VND", category: "Khác" },
    ]);
    expect(parsed.items.map((i) => i.kind)).toEqual(["idea", "task"]);
    expect(parsed.needsConfirm).toHaveLength(1);
  });

  it("returns a logFrictionless result matching its outputSchema", async () => {
    mockDb.$transaction.mockImplementation(async (fn: (tx: typeof mockDb) => unknown) =>
      fn(mockDb),
    );
    mockDb.item.findMany.mockResolvedValue([{ id: "h-water", title: "Uống nước" }]);
    mockDb.habitLog.findFirst.mockResolvedValue(null);
    mockDb.checkIn.create.mockResolvedValue({ id: "ci-1", energy: 2, valence: null });
    mockDb.financeTransaction.create.mockResolvedValue({ id: "tx-1" });
    mockDb.item.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      itemRow({ id: "note-1", ...data }),
    );

    const result = await rpc(35, "tools/call", {
      name: "logFrictionless",
      arguments: {
        energy: 2,
        habits: [{ title: "uống nước" }],
        expenses: [{ amount: "50k", note: "ăn trưa" }],
        note: "mệt",
      },
    });

    expect(result.isError, result.content[0].text).not.toBe(true);
    const parsed = logFrictionlessOutputSchema.parse(result.structuredContent);
    expect(result.structuredContent).toEqual(JSON.parse(result.content[0].text));
    expect(parsed).toEqual({
      checkIn: { id: "ci-1", energy: 2, valence: null },
      habits: [{ itemId: "h-water", title: "Uống nước", alreadyLogged: false }],
      transactions: [{ id: "tx-1", amount: 50_000, currency: "VND", category: "Khác" }],
      needsConfirm: [],
      noteItemId: "note-1",
    });
  });

  it("returns a failed triageChaos transaction as isError", async () => {
    mockDb.$transaction.mockRejectedValue(new Error("db down"));

    const result = await rpc(34, "tools/call", {
      name: "triageChaos",
      arguments: { entries: [{ kind: "task", text: "gọi mẹ" }] },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });

  it("returns a thrown tool error as isError text without structuredContent", async () => {
    mockDb.item.findUnique.mockResolvedValue(null);
    const result = await rpc(20, "tools/call", {
      name: "manageTask",
      arguments: { action: "get", taskId: "missing" },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Task not found.");
    expect(result.structuredContent).toBeUndefined();
  });
});
