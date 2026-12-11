import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth } = vi.hoisted(() => {
  const mockDb = {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
    },
    domain: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    item: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    project: {
      findMany: vi.fn(),
    },
    habitLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
    },
    financeTransaction: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      aggregate: vi.fn(),
    },
    financeBudget: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    financeAccount: {
      findMany: vi.fn(),
    },
    userMemory: {
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    pendingAction: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
  };

  const mockRequireAuth = vi.fn();
  return { mockDb, mockRequireAuth };
});

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { DELETE, GET, OPTIONS, POST } from "@/routes/api/mcp";

const MCP_URL = "http://localhost:3000/api/mcp";

function makeJsonRpcPost(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Request {
  return new Request(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: "Bearer lifeos_test_token",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      ...body,
    }),
  });
}

describe("Life OS MCP HTTP endpoint (/api/mcp)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "api-token",
      tokenId: "tok-mcp-1",
      twoFactorVerified: true,
      via: "api-token",
    });
    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
    mockDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
      }),
    });
  });

  it("handles OPTIONS preflight with 204 and CORS headers", async () => {
    const res = await OPTIONS();

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("POST, GET, DELETE, OPTIONS");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    expect(res.headers.get("Access-Control-Expose-Headers")).toBe("Mcp-Session-Id");
  });

  it("rejects unauthenticated POST with 401, WWW-Authenticate, and JSON-RPC -32001", async () => {
    mockRequireAuth.mockResolvedValueOnce(null);

    const res = await POST(
      makeJsonRpcPost({ id: 1, method: "initialize", params: {} }, { Authorization: "" }),
    );
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe('Bearer realm="life-os-mcp"');
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(json).toEqual({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message: "Unauthorized. Provide Authorization: Bearer <API_TOKEN>.",
      },
      id: null,
    });
  });

  it("rejects GET and DELETE with 405, Allow header, and JSON-RPC -32000", async () => {
    const getRes = await GET();
    const deleteRes = await DELETE();

    for (const res of [getRes, deleteRes]) {
      const json = await res.json();
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("POST, OPTIONS");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(json).toEqual({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Method not allowed. Life OS MCP runs in stateless Streamable HTTP POST mode.",
        },
        id: null,
      });
    }
  });

  it("handles authenticated POST initialize with capabilities and works with Accept: application/json", async () => {
    const req = makeJsonRpcPost(
      {
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "openbot-test", version: "1.0.0" },
        },
      },
      { Accept: "application/json" },
    );

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(mockRequireAuth).toHaveBeenCalledWith(expect.any(Request), { allowApiToken: true });
    expect(json.result.serverInfo).toEqual({ name: "life-os", version: "1.0.0" });
    expect(json.result.capabilities.tools).toBeDefined();
    expect(json.result.capabilities.resources).toBeDefined();
    expect(json.result.capabilities.prompts).toBeDefined();
    expect(json.result.instructions).toContain("PendingAction");
  });

  it("lists all 21 tools via tools/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 2, method: "tools/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const toolNames = (json.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toHaveLength(21);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "getTodayContext",
        "searchItems",
        "quickCaptureItem",
        "logFinanceTransaction",
        "manageSavingsGoal",
        "manageRecurringExpense",
        "completeTask",
        "toggleHabit",
        "manageHabit",
        "manageJournal",
        "manageSymptom",
        "manageContact",
        "manageTask",
        "saveUserMemory",
        "proposeGoalDecomposition",
        "proposeDailyTimeBlocks",
        "proposeGuiltFreeReschedule",
        "proposeBudgetUpdate",
        "getFinanceSummary",
        "listPendingActions",
        "listGoalsAndProjects",
      ]),
    );
  });

  it("lists all 4 resources via resources/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 3, method: "resources/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const uris = (json.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    expect(uris).toHaveLength(4);
    expect(uris).toEqual(
      expect.arrayContaining([
        "lifeos://context/today",
        "lifeos://finance/summary",
        "lifeos://actions/pending",
        "lifeos://domains",
      ]),
    );
  });

  it("lists all 3 prompts via prompts/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 4, method: "prompts/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const promptNames = (json.result.prompts as Array<{ name: string }>).map((p) => p.name);
    expect(promptNames).toHaveLength(3);
    expect(promptNames).toEqual(
      expect.arrayContaining(["morning_briefing", "evening_checkin", "goal_breakdown"]),
    );
  });

  it("executes tools/call listPendingActions cleanly", async () => {
    const createdAt = new Date("2026-12-11T01:00:00.000Z");
    const expiresAt = new Date("2026-12-13T01:00:00.000Z");
    mockDb.pendingAction.findMany.mockResolvedValueOnce([
      {
        id: "pa-mcp-1",
        source: "mcp",
        channelRef: { tokenId: "tok-mcp-1" },
        actionType: "budget_update",
        summary: "Set Food budget to 5,000,000 VND",
        payload: { month: "2026-12", category: "Food", limitAmount: 5000000, currency: "VND" },
        status: "pending",
        expiresAt,
        resolvedAt: null,
        resolvedBy: null,
        createdAt,
      },
    ]);

    const res = await POST(
      makeJsonRpcPost({
        id: 5,
        method: "tools/call",
        params: {
          name: "listPendingActions",
          arguments: { status: "pending", limit: 10 },
        },
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result.isError).not.toBe(true);
    expect(mockDb.pendingAction.findMany).toHaveBeenCalledWith({
      where: { status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    const parsedText = JSON.parse(json.result.content[0].text);
    expect(parsedText.count).toBe(1);
    expect(parsedText.actions[0]).toMatchObject({
      id: "pa-mcp-1",
      source: "mcp",
      actionType: "budget_update",
      status: "pending",
    });
  });

  it("executes tools/call proposeBudgetUpdate creating PendingAction with source mcp", async () => {
    mockDb.pendingAction.create.mockResolvedValueOnce({
      id: "pa-new-1",
      source: "mcp",
      channelRef: { tokenId: "tok-mcp-1" },
      actionType: "budget_update",
      summary: "Update December Food budget",
      payload: {
        month: "2026-12",
        category: "Food",
        limitAmount: 6000000,
        currency: "VND",
      },
      status: "pending",
      expiresAt: new Date("2026-12-13T01:00:00.000Z"),
      resolvedAt: null,
      resolvedBy: null,
      error: null,
      createdAt: new Date("2026-12-11T01:00:00.000Z"),
      updatedAt: new Date("2026-12-11T01:00:00.000Z"),
    });

    const res = await POST(
      makeJsonRpcPost({
        id: 6,
        method: "tools/call",
        params: {
          name: "proposeBudgetUpdate",
          arguments: {
            summary: "Update December Food budget",
            month: "2026-12",
            category: "Food",
            limitAmount: 6000000,
          },
        },
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result.isError).not.toBe(true);
    expect(mockDb.pendingAction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        source: "mcp",
        channelRef: { tokenId: "tok-mcp-1" },
        actionType: "budget_update",
        summary: "Update December Food budget",
        status: "pending",
        payload: {
          month: "2026-12",
          category: "Food",
          limitAmount: 6000000,
          currency: "VND",
        },
      }),
    });

    const parsedText = JSON.parse(json.result.content[0].text);
    expect(parsedText).toEqual({
      pendingActionId: "pa-new-1",
      status: "pending",
      actionType: "budget_update",
      summary: "Update December Food budget",
    });
  });

  it("reads lifeos://domains and executes listGoalsAndProjects", async () => {
    mockDb.domain.findMany.mockResolvedValueOnce([
      {
        id: "dom-work",
        key: "work",
        name: "Công việc",
        description: "Deep work and deliverables",
        color: "#f59e0b",
        order: 1,
        _count: { items: 4, projects: 2 },
      },
    ]);

    const resourceRes = await POST(
      makeJsonRpcPost({
        id: 7,
        method: "resources/read",
        params: { uri: "lifeos://domains" },
      }),
    );
    const resourceJson = await resourceRes.json();
    expect(resourceRes.status).toBe(200);
    const domainsPayload = JSON.parse(resourceJson.result.contents[0].text);
    expect(domainsPayload.domains[0]).toMatchObject({
      key: "work",
      itemCount: 4,
      projectCount: 2,
    });

    mockDb.project.findMany.mockResolvedValueOnce([
      {
        id: "proj-1",
        name: "Launch MCP Server",
        description: "Connect OpenBot",
        domain: { key: "work", name: "Công việc" },
        status: "active",
        progress: 60,
        _count: { items: 3 },
        targetDate: null,
      },
    ]);
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "goal-1",
        title: "Ship Life OS MCP",
        content: null,
        domain: { key: "work", name: "Công việc" },
        project: { id: "proj-1", name: "Launch MCP Server" },
        priority: 3,
        dueDate: null,
      },
    ]);

    const goalsRes = await POST(
      makeJsonRpcPost({
        id: 8,
        method: "tools/call",
        params: {
          name: "listGoalsAndProjects",
          arguments: { domainKey: "work" },
        },
      }),
    );
    const goalsJson = await goalsRes.json();
    expect(goalsRes.status).toBe(200);
    const goalsPayload = JSON.parse(goalsJson.result.content[0].text);
    expect(goalsPayload.counts).toEqual({ projects: 1, goals: 1 });
    expect(goalsPayload.projects[0].name).toBe("Launch MCP Server");
    expect(goalsPayload.goals[0].title).toBe("Ship Life OS MCP");
  });

  it("executes manageSavingsGoal (create and contribute with transaction)", async () => {
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-fin" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "goal-new-1",
      title: "Quỹ khẩn cấp",
      type: "finance",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        target: 50_000_000,
        amount: 50_000_000,
        current: 10_000_000,
        currency: "VND",
      }),
    });

    const createRes = await POST(
      makeJsonRpcPost({
        id: 9,
        method: "tools/call",
        params: {
          name: "manageSavingsGoal",
          arguments: {
            action: "create",
            title: "Quỹ khẩn cấp",
            target: 50_000_000,
            current: 10_000_000,
          },
        },
      }),
    );
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(createJson.result.isError).not.toBe(true);
    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: "Quỹ khẩn cấp",
        type: "finance",
        status: "active",
        domainId: "dom-fin",
        metadata: JSON.stringify({
          kind: "goal",
          target: 50_000_000,
          amount: 50_000_000,
          current: 10_000_000,
          currency: "VND",
        }),
      }),
    });
    expect(JSON.parse(createJson.result.content[0].text)).toMatchObject({
      action: "create",
      goal: { id: "goal-new-1", target: 50_000_000, current: 10_000_000, percent: 20 },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "goal-new-1",
      title: "Quỹ khẩn cấp",
      type: "finance",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        target: 50_000_000,
        amount: 50_000_000,
        current: 10_000_000,
        currency: "VND",
      }),
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "goal-new-1" });
    mockDb.financeTransaction.create.mockResolvedValueOnce({ id: "tx-save-1" });

    const contribRes = await POST(
      makeJsonRpcPost({
        id: 10,
        method: "tools/call",
        params: {
          name: "manageSavingsGoal",
          arguments: {
            action: "contribute",
            goalId: "goal-new-1",
            contributeAmount: 5_000_000,
            recordTransaction: true,
          },
        },
      }),
    );
    const contribJson = await contribRes.json();
    expect(contribRes.status).toBe(200);
    expect(contribJson.result.isError).not.toBe(true);
    expect(mockDb.item.update).toHaveBeenCalledWith({
      where: { id: "goal-new-1" },
      data: {
        metadata: JSON.stringify({
          kind: "goal",
          target: 50_000_000,
          amount: 50_000_000,
          current: 15_000_000,
          currency: "VND",
        }),
      },
    });
    expect(mockDb.financeTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: "saving",
        amount: 5_000_000,
        currency: "VND",
        category: "Tiết kiệm",
        note: "Nạp mục tiêu: Quỹ khẩn cấp",
      }),
    });
    expect(JSON.parse(contribJson.result.content[0].text)).toMatchObject({
      action: "contribute",
      goal: { id: "goal-new-1", current: 15_000_000, percent: 30 },
      transactionId: "tx-save-1",
    });
  });

  it("executes manageRecurringExpense (create, update, delete) and logFinanceTransaction recurringRule", async () => {
    mockDb.financeTransaction.create.mockResolvedValueOnce({
      id: "sub-1",
      kind: "expense",
      amount: 1_200_000,
      currency: "VND",
      category: "Hóa đơn",
      note: "iCloud",
      recurringRule: "yearly",
    });

    const createSubRes = await POST(
      makeJsonRpcPost({
        id: 11,
        method: "tools/call",
        params: {
          name: "manageRecurringExpense",
          arguments: {
            action: "create",
            title: "iCloud",
            category: "Hóa đơn",
            amount: 1_200_000,
            recurringRule: "yearly",
          },
        },
      }),
    );
    const createSubJson = await createSubRes.json();
    expect(createSubRes.status).toBe(200);
    expect(JSON.parse(createSubJson.result.content[0].text)).toMatchObject({
      action: "create",
      subscription: {
        id: "sub-1",
        title: "iCloud",
        amount: 1_200_000,
        recurringRule: "yearly",
        monthlyEquivalent: 100_000,
      },
    });

    mockDb.financeTransaction.findUnique.mockResolvedValueOnce({
      id: "sub-1",
      kind: "expense",
      amount: 1_200_000,
      currency: "VND",
      category: "Hóa đơn",
      note: "iCloud",
      recurringRule: "yearly",
    });
    mockDb.financeTransaction.update.mockResolvedValueOnce({
      id: "sub-1",
      kind: "expense",
      amount: 260_000,
      currency: "VND",
      category: "Giải trí",
      note: "Netflix",
      recurringRule: "monthly",
    });

    const updateSubRes = await POST(
      makeJsonRpcPost({
        id: 12,
        method: "tools/call",
        params: {
          name: "manageRecurringExpense",
          arguments: {
            action: "update",
            transactionId: "sub-1",
            title: "Netflix",
            category: "Giải trí",
            amount: 260_000,
            recurringRule: "monthly",
          },
        },
      }),
    );
    const updateSubJson = await updateSubRes.json();
    expect(updateSubRes.status).toBe(200);
    expect(JSON.parse(updateSubJson.result.content[0].text)).toMatchObject({
      action: "update",
      subscription: {
        id: "sub-1",
        title: "Netflix",
        amount: 260_000,
        recurringRule: "monthly",
        monthlyEquivalent: 260_000,
      },
    });

    mockDb.financeTransaction.findUnique.mockResolvedValueOnce({
      id: "sub-1",
      category: "Giải trí",
      note: "Netflix",
    });
    mockDb.financeTransaction.delete.mockResolvedValueOnce({ id: "sub-1" });

    const deleteSubRes = await POST(
      makeJsonRpcPost({
        id: 13,
        method: "tools/call",
        params: {
          name: "manageRecurringExpense",
          arguments: { action: "delete", transactionId: "sub-1" },
        },
      }),
    );
    const deleteSubJson = await deleteSubRes.json();
    expect(deleteSubRes.status).toBe(200);
    expect(JSON.parse(deleteSubJson.result.content[0].text)).toMatchObject({
      action: "delete",
      deleted: true,
      id: "sub-1",
    });

    mockDb.financeTransaction.create.mockResolvedValueOnce({
      id: "tx-rec-1",
      kind: "expense",
      amount: 500_000,
      currency: "VND",
      category: "Gym",
      note: "Thẻ tập tháng",
      recurringRule: "monthly",
      occurredAt: new Date("2026-12-11T02:00:00.000Z"),
    });
    mockDb.financeBudget.findUnique.mockResolvedValueOnce(null);
    mockDb.financeTransaction.aggregate.mockResolvedValueOnce({ _sum: { amount: 500_000 } });

    const logRes = await POST(
      makeJsonRpcPost({
        id: 14,
        method: "tools/call",
        params: {
          name: "logFinanceTransaction",
          arguments: {
            kind: "expense",
            amount: 500_000,
            category: "Gym",
            note: "Thẻ tập tháng",
            recurringRule: "monthly",
          },
        },
      }),
    );
    const logJson = await logRes.json();
    expect(logRes.status).toBe(200);
    expect(mockDb.financeTransaction.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        recurringRule: "monthly",
      }),
    });
    expect(JSON.parse(logJson.result.content[0].text)).toMatchObject({
      logged: true,
      transaction: { id: "tx-rec-1", recurringRule: "monthly" },
    });
  });

  it("executes manageHabit (create, list, update, archive) and toggleHabit with quantitative value", async () => {
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-life" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "habit-1",
      type: "habit",
      title: "Uống nước",
      content: "Uống đủ nước mỗi ngày",
      status: "active",
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
      metadata: JSON.stringify({ cadence: "daily", target: 2000, unit: "ml" }),
    });

    const createRes = await POST(
      makeJsonRpcPost({
        id: 15,
        method: "tools/call",
        params: {
          name: "manageHabit",
          arguments: {
            action: "create",
            title: "Uống nước",
            content: "Uống đủ nước mỗi ngày",
            cadence: "daily",
            target: 2000,
            unit: "ml",
          },
        },
      }),
    );
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(JSON.parse(createJson.result.content[0].text)).toMatchObject({
      action: "create",
      habit: {
        id: "habit-1",
        title: "Uống nước",
        cadence: "daily",
        target: 2000,
        unit: "ml",
      },
    });

    mockDb.habitLog.findFirst.mockResolvedValueOnce(null);
    mockDb.habitLog.create.mockResolvedValueOnce({
      id: "hlog-1",
      itemId: "habit-1",
      date: new Date("2026-12-11T00:00:00.000Z"),
      value: 500,
      note: "Buổi sáng",
    });
    mockDb.habitLog.findMany.mockResolvedValueOnce([
      { date: new Date("2026-12-11T00:00:00.000Z"), value: 500 },
    ]);

    const toggleRes = await POST(
      makeJsonRpcPost({
        id: 16,
        method: "tools/call",
        params: {
          name: "toggleHabit",
          arguments: {
            itemId: "habit-1",
            date: "2026-12-11",
            value: 500,
            note: "Buổi sáng",
          },
        },
      }),
    );
    const toggleJson = await toggleRes.json();
    expect(toggleRes.status).toBe(200);
    expect(mockDb.habitLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        itemId: "habit-1",
        value: 500,
        note: "Buổi sáng",
      }),
    });
    expect(JSON.parse(toggleJson.result.content[0].text)).toMatchObject({
      itemId: "habit-1",
      logged: true,
      value: 500,
    });

    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "habit-1",
        type: "habit",
        title: "Uống nước",
        status: "active",
        domain: { key: "life", name: "Cuộc sống" },
        project: null,
        metadata: JSON.stringify({ cadence: "daily", target: 2000, unit: "ml" }),
        habitLogs: [{ date: new Date(), value: 500, note: "Buổi sáng" }],
      },
    ]);

    const listRes = await POST(
      makeJsonRpcPost({
        id: 17,
        method: "tools/call",
        params: { name: "manageHabit", arguments: { action: "list" } },
      }),
    );
    const listJson = await listRes.json();
    expect(listRes.status).toBe(200);
    expect(JSON.parse(listJson.result.content[0].text)).toMatchObject({
      action: "list",
      count: 1,
      habits: [
        expect.objectContaining({
          id: "habit-1",
          doneToday: true,
          recentLogs: [expect.objectContaining({ value: 500 })],
        }),
      ],
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "habit-1",
      type: "habit",
      title: "Uống nước",
      status: "active",
      metadata: JSON.stringify({ cadence: "daily", target: 2000, unit: "ml" }),
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "habit-1",
      type: "habit",
      title: "Uống nước lọc",
      status: "active",
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
      metadata: JSON.stringify({ cadence: "weekdays", target: 2500, unit: "ml" }),
    });

    const updateRes = await POST(
      makeJsonRpcPost({
        id: 18,
        method: "tools/call",
        params: {
          name: "manageHabit",
          arguments: {
            action: "update",
            habitId: "habit-1",
            newTitle: "Uống nước lọc",
            cadence: "weekdays",
            target: 2500,
          },
        },
      }),
    );
    const updateJson = await updateRes.json();
    expect(updateRes.status).toBe(200);
    expect(JSON.parse(updateJson.result.content[0].text)).toMatchObject({
      action: "update",
      habit: {
        id: "habit-1",
        title: "Uống nước lọc",
        cadence: "weekdays",
        target: 2500,
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "habit-1",
      type: "habit",
      title: "Uống nước lọc",
      status: "active",
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "habit-1", status: "archived" });

    const archiveRes = await POST(
      makeJsonRpcPost({
        id: 19,
        method: "tools/call",
        params: {
          name: "manageHabit",
          arguments: { action: "archive", habitId: "habit-1" },
        },
      }),
    );
    const archiveJson = await archiveRes.json();
    expect(archiveRes.status).toBe(200);
    expect(JSON.parse(archiveJson.result.content[0].text)).toMatchObject({
      action: "archive",
      archived: true,
      habitId: "habit-1",
    });
  });

  it("executes manageJournal (create, get, update with appendContent, list, archive)", async () => {
    const entryDate = new Date("2026-12-11T08:00:00.000Z");
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-life" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "journal-1",
      type: "journal",
      title: "Buổi sáng bình yên",
      content: "Ngủ dậy sớm và uống cà phê.",
      status: "active",
      scheduledAt: entryDate,
      createdAt: entryDate,
      updatedAt: entryDate,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
      metadata: JSON.stringify({ mood: 4 }),
    });

    const createRes = await POST(
      makeJsonRpcPost({
        id: 20,
        method: "tools/call",
        params: {
          name: "manageJournal",
          arguments: {
            action: "create",
            title: "Buổi sáng bình yên",
            content: "Ngủ dậy sớm và uống cà phê.",
            mood: 4,
            scheduledAt: "2026-12-11T08:00:00.000Z",
          },
        },
      }),
    );
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(JSON.parse(createJson.result.content[0].text)).toMatchObject({
      action: "create",
      entry: {
        id: "journal-1",
        mood: 4,
        content: "Ngủ dậy sớm và uống cà phê.",
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "journal-1",
      type: "journal",
      title: "Buổi sáng bình yên",
      content: "Ngủ dậy sớm và uống cà phê.",
      status: "active",
      scheduledAt: entryDate,
      createdAt: entryDate,
      updatedAt: entryDate,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
      metadata: JSON.stringify({ mood: 4 }),
    });

    const getRes = await POST(
      makeJsonRpcPost({
        id: 21,
        method: "tools/call",
        params: {
          name: "manageJournal",
          arguments: { action: "get", journalId: "journal-1" },
        },
      }),
    );
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(JSON.parse(getJson.result.content[0].text)).toMatchObject({
      action: "get",
      entry: {
        id: "journal-1",
        content: "Ngủ dậy sớm và uống cà phê.",
        mood: 4,
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "journal-1",
      type: "journal",
      title: "Buổi sáng bình yên",
      content: "Ngủ dậy sớm và uống cà phê.",
      status: "active",
      metadata: JSON.stringify({ mood: 4 }),
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "journal-1",
      type: "journal",
      title: "Buổi sáng bình yên",
      content: "Ngủ dậy sớm và uống cà phê.\n\nBuổi chiều hoàn thành xong báo cáo.",
      status: "active",
      scheduledAt: entryDate,
      createdAt: entryDate,
      updatedAt: entryDate,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
      metadata: JSON.stringify({ mood: 5 }),
    });

    const updateRes = await POST(
      makeJsonRpcPost({
        id: 22,
        method: "tools/call",
        params: {
          name: "manageJournal",
          arguments: {
            action: "update",
            journalId: "journal-1",
            appendContent: "Buổi chiều hoàn thành xong báo cáo.",
            mood: 5,
          },
        },
      }),
    );
    const updateJson = await updateRes.json();
    expect(updateRes.status).toBe(200);
    expect(mockDb.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          content: "Ngủ dậy sớm và uống cà phê.\n\nBuổi chiều hoàn thành xong báo cáo.",
          metadata: JSON.stringify({ mood: 5 }),
        }),
      }),
    );
    expect(JSON.parse(updateJson.result.content[0].text)).toMatchObject({
      action: "update",
      entry: { mood: 5 },
    });

    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "journal-1",
        type: "journal",
        title: "Buổi sáng bình yên",
        content: "Ngủ dậy sớm và uống cà phê.",
        status: "active",
        scheduledAt: entryDate,
        createdAt: entryDate,
        updatedAt: entryDate,
        domain: { key: "life", name: "Cuộc sống" },
        project: null,
        metadata: JSON.stringify({ mood: 5 }),
      },
    ]);

    const listRes = await POST(
      makeJsonRpcPost({
        id: 23,
        method: "tools/call",
        params: {
          name: "manageJournal",
          arguments: { action: "list", query: "cà phê", includeContent: true },
        },
      }),
    );
    const listJson = await listRes.json();
    expect(listRes.status).toBe(200);
    expect(JSON.parse(listJson.result.content[0].text)).toMatchObject({
      action: "list",
      count: 1,
      entries: [expect.objectContaining({ id: "journal-1", mood: 5 })],
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "journal-1",
      type: "journal",
      title: "Buổi sáng bình yên",
      status: "active",
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "journal-1", status: "archived" });

    const archiveRes = await POST(
      makeJsonRpcPost({
        id: 24,
        method: "tools/call",
        params: {
          name: "manageJournal",
          arguments: { action: "archive", journalId: "journal-1" },
        },
      }),
    );
    expect(archiveRes.status).toBe(200);
    expect(JSON.parse((await archiveRes.json()).result.content[0].text)).toMatchObject({
      action: "archive",
      archived: true,
      journalId: "journal-1",
    });
  });

  it("executes manageSymptom (log, list with minSeverity, update, archive)", async () => {
    const loggedAt = new Date("2026-12-11T07:00:00.000Z");
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-life" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "sym-1",
      type: "symptom",
      title: "Đau nửa đầu",
      content: "Sau khi nhìn màn hình lâu",
      status: "active",
      scheduledAt: loggedAt,
      createdAt: loggedAt,
      updatedAt: loggedAt,
      domain: { key: "life" },
      metadata: JSON.stringify({ severity: 4 }),
    });

    const logRes = await POST(
      makeJsonRpcPost({
        id: 25,
        method: "tools/call",
        params: {
          name: "manageSymptom",
          arguments: {
            action: "log",
            title: "Đau nửa đầu",
            severity: 4,
            content: "Sau khi nhìn màn hình lâu",
            scheduledAt: "2026-12-11T07:00:00.000Z",
          },
        },
      }),
    );
    const logJson = await logRes.json();
    expect(logRes.status).toBe(200);
    expect(JSON.parse(logJson.result.content[0].text)).toMatchObject({
      action: "log",
      symptom: { id: "sym-1", title: "Đau nửa đầu", severity: 4 },
    });

    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "sym-1",
        type: "symptom",
        title: "Đau nửa đầu",
        status: "active",
        scheduledAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        domain: { key: "life" },
        metadata: JSON.stringify({ severity: 4 }),
      },
      {
        id: "sym-2",
        type: "symptom",
        title: "Mỏi mắt nhẹ",
        status: "active",
        scheduledAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        domain: { key: "life" },
        metadata: JSON.stringify({ severity: 2 }),
      },
    ]);

    const listRes = await POST(
      makeJsonRpcPost({
        id: 26,
        method: "tools/call",
        params: {
          name: "manageSymptom",
          arguments: { action: "list", minSeverity: 3 },
        },
      }),
    );
    const listJson = await listRes.json();
    expect(listRes.status).toBe(200);
    expect(JSON.parse(listJson.result.content[0].text)).toMatchObject({
      action: "list",
      count: 1,
      symptoms: [expect.objectContaining({ id: "sym-1", severity: 4 })],
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "sym-1",
      type: "symptom",
      title: "Đau nửa đầu",
      status: "active",
      metadata: JSON.stringify({ severity: 4 }),
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "sym-1",
      type: "symptom",
      title: "Đau nửa đầu",
      status: "done",
      scheduledAt: loggedAt,
      createdAt: loggedAt,
      updatedAt: loggedAt,
      domain: { key: "life" },
      metadata: JSON.stringify({ severity: 2 }),
    });

    const updateRes = await POST(
      makeJsonRpcPost({
        id: 27,
        method: "tools/call",
        params: {
          name: "manageSymptom",
          arguments: {
            action: "update",
            symptomId: "sym-1",
            severity: 2,
            status: "done",
          },
        },
      }),
    );
    expect(updateRes.status).toBe(200);
    expect(JSON.parse((await updateRes.json()).result.content[0].text)).toMatchObject({
      action: "update",
      symptom: { id: "sym-1", severity: 2, status: "done" },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "sym-1",
      type: "symptom",
      title: "Đau nửa đầu",
      status: "done",
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "sym-1", status: "archived" });

    const archiveRes = await POST(
      makeJsonRpcPost({
        id: 28,
        method: "tools/call",
        params: {
          name: "manageSymptom",
          arguments: { action: "archive", symptomId: "sym-1" },
        },
      }),
    );
    expect(archiveRes.status).toBe(200);
    expect(JSON.parse((await archiveRes.json()).result.content[0].text)).toMatchObject({
      action: "archive",
      archived: true,
      symptomId: "sym-1",
    });
  });

  it("executes manageContact (create, list onlyDue, log_contact, update, archive)", async () => {
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-life" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh",
      content: "Bạn đại học",
      status: "active",
      updatedAt: new Date(),
      domain: { key: "life" },
      metadata: JSON.stringify({
        relationship: "close friend",
        birthday: "1996-05-12",
        lastContact: "2026-10-01",
      }),
    });

    const createRes = await POST(
      makeJsonRpcPost({
        id: 29,
        method: "tools/call",
        params: {
          name: "manageContact",
          arguments: {
            action: "create",
            name: "Minh Anh",
            relationship: "close friend",
            birthday: "1996-05-12",
            lastContact: "2026-10-01",
            content: "Bạn đại học",
          },
        },
      }),
    );
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(JSON.parse(createJson.result.content[0].text)).toMatchObject({
      action: "create",
      contact: {
        id: "contact-1",
        name: "Minh Anh",
        relationship: "close friend",
        cadenceDays: 14,
        overdue: true,
      },
    });

    const recentDate = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "contact-1",
        type: "contact",
        title: "Minh Anh",
        status: "active",
        domain: { key: "life" },
        metadata: JSON.stringify({ relationship: "close friend", lastContact: "2026-10-01" }),
      },
      {
        id: "contact-2",
        type: "contact",
        title: "Lan",
        status: "active",
        domain: { key: "life" },
        metadata: JSON.stringify({ relationship: "friend", lastContact: recentDate }),
      },
    ]);

    const listRes = await POST(
      makeJsonRpcPost({
        id: 30,
        method: "tools/call",
        params: {
          name: "manageContact",
          arguments: { action: "list", onlyDue: true },
        },
      }),
    );
    const listJson = await listRes.json();
    expect(listRes.status).toBe(200);
    expect(JSON.parse(listJson.result.content[0].text)).toMatchObject({
      action: "list",
      count: 1,
      dueCount: 1,
      contacts: [expect.objectContaining({ id: "contact-1", overdue: true })],
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh",
      content: "Bạn đại học",
      status: "active",
      metadata: JSON.stringify({
        relationship: "close friend",
        birthday: "1996-05-12",
        lastContact: "2026-10-01",
      }),
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh",
      content: "Bạn đại học\n[2026-12-11] Uống cà phê hỏi thăm công việc mới",
      status: "active",
      updatedAt: new Date(),
      domain: { key: "life" },
      metadata: JSON.stringify({
        relationship: "close friend",
        birthday: "1996-05-12",
        lastContact: "2026-12-11",
      }),
    });

    const logContactRes = await POST(
      makeJsonRpcPost({
        id: 31,
        method: "tools/call",
        params: {
          name: "manageContact",
          arguments: {
            action: "log_contact",
            contactId: "contact-1",
            contactedAt: "2026-12-11",
            note: "Uống cà phê hỏi thăm công việc mới",
          },
        },
      }),
    );
    const logContactJson = await logContactRes.json();
    expect(logContactRes.status).toBe(200);
    expect(mockDb.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          content: "Bạn đại học\n[2026-12-11] Uống cà phê hỏi thăm công việc mới",
        }),
      }),
    );
    expect(JSON.parse(logContactJson.result.content[0].text)).toMatchObject({
      action: "log_contact",
      contact: {
        id: "contact-1",
        lastContact: "2026-12-11",
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh",
      status: "active",
      metadata: JSON.stringify({ relationship: "close friend", lastContact: "2026-12-11" }),
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh Nguyễn",
      status: "active",
      updatedAt: new Date(),
      domain: { key: "life" },
      metadata: JSON.stringify({ relationship: "family", lastContact: "2026-12-11" }),
    });

    const updateRes = await POST(
      makeJsonRpcPost({
        id: 32,
        method: "tools/call",
        params: {
          name: "manageContact",
          arguments: {
            action: "update",
            contactId: "contact-1",
            newName: "Minh Anh Nguyễn",
            relationship: "family",
          },
        },
      }),
    );
    expect(updateRes.status).toBe(200);
    expect(JSON.parse((await updateRes.json()).result.content[0].text)).toMatchObject({
      action: "update",
      contact: {
        id: "contact-1",
        name: "Minh Anh Nguyễn",
        relationship: "family",
        cadenceDays: 14,
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "contact-1",
      type: "contact",
      title: "Minh Anh Nguyễn",
      status: "active",
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "contact-1", status: "archived" });

    const archiveRes = await POST(
      makeJsonRpcPost({
        id: 33,
        method: "tools/call",
        params: {
          name: "manageContact",
          arguments: { action: "archive", contactId: "contact-1" },
        },
      }),
    );
    expect(archiveRes.status).toBe(200);
    expect(JSON.parse((await archiveRes.json()).result.content[0].text)).toMatchObject({
      action: "archive",
      archived: true,
      contactId: "contact-1",
    });
  });

  it("executes manageTask (create, get, update done, reopen, archive)", async () => {
    const now = new Date("2026-12-11T09:00:00.000Z");
    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-life" });
    mockDb.item.create.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      content: "Mang theo thẻ BHYT",
      status: "active",
      priority: 3,
      energy: 2,
      durationMinutes: 60,
      scheduledAt: now,
      dueDate: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
    });

    const createRes = await POST(
      makeJsonRpcPost({
        id: 34,
        method: "tools/call",
        params: {
          name: "manageTask",
          arguments: {
            action: "create",
            title: "Khám sức khỏe định kỳ",
            content: "Mang theo thẻ BHYT",
            priority: 3,
            energy: 2,
            durationMinutes: 60,
            scheduledAt: "2026-12-11T09:00:00.000Z",
            dueDate: "2026-12-11T09:00:00.000Z",
          },
        },
      }),
    );
    expect(createRes.status).toBe(200);
    expect(JSON.parse((await createRes.json()).result.content[0].text)).toMatchObject({
      action: "create",
      task: {
        id: "task-1",
        title: "Khám sức khỏe định kỳ",
        priority: 3,
        energy: 2,
        durationMinutes: 60,
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      content: "Mang theo thẻ BHYT",
      status: "active",
      priority: 3,
      energy: 2,
      durationMinutes: 60,
      scheduledAt: now,
      dueDate: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
    });

    const getRes = await POST(
      makeJsonRpcPost({
        id: 35,
        method: "tools/call",
        params: {
          name: "manageTask",
          arguments: { action: "get", taskId: "task-1" },
        },
      }),
    );
    expect(getRes.status).toBe(200);
    expect(JSON.parse((await getRes.json()).result.content[0].text)).toMatchObject({
      action: "get",
      task: {
        id: "task-1",
        content: "Mang theo thẻ BHYT",
        energy: 2,
      },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      status: "active",
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      status: "done",
      completedAt: now,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
    });

    const doneRes = await POST(
      makeJsonRpcPost({
        id: 36,
        method: "tools/call",
        params: {
          name: "manageTask",
          arguments: { action: "update", taskId: "task-1", status: "done" },
        },
      }),
    );
    expect(doneRes.status).toBe(200);
    expect(mockDb.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "done",
          completedAt: expect.any(Date),
        }),
      }),
    );
    expect(JSON.parse((await doneRes.json()).result.content[0].text)).toMatchObject({
      action: "update",
      task: { id: "task-1", status: "done" },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      status: "done",
    });
    mockDb.item.update.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      status: "active",
      completedAt: null,
      domain: { key: "life", name: "Cuộc sống" },
      project: null,
    });

    const reopenRes = await POST(
      makeJsonRpcPost({
        id: 37,
        method: "tools/call",
        params: {
          name: "manageTask",
          arguments: { action: "reopen", taskId: "task-1" },
        },
      }),
    );
    expect(reopenRes.status).toBe(200);
    expect(mockDb.item.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: "active", completedAt: null },
      }),
    );
    expect(JSON.parse((await reopenRes.json()).result.content[0].text)).toMatchObject({
      action: "reopen",
      task: { id: "task-1", status: "active", completedAt: null },
    });

    mockDb.item.findUnique.mockResolvedValueOnce({
      id: "task-1",
      type: "task",
      title: "Khám sức khỏe định kỳ",
      status: "active",
    });
    mockDb.item.update.mockResolvedValueOnce({ id: "task-1", status: "archived" });

    const archiveRes = await POST(
      makeJsonRpcPost({
        id: 38,
        method: "tools/call",
        params: {
          name: "manageTask",
          arguments: { action: "archive", taskId: "task-1" },
        },
      }),
    );
    expect(archiveRes.status).toBe(200);
    expect(JSON.parse((await archiveRes.json()).result.content[0].text)).toMatchObject({
      action: "archive",
      archived: true,
      taskId: "task-1",
    });
  });
});
