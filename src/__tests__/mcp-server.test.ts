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

  it("lists all 16 tools via tools/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 2, method: "tools/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const toolNames = (json.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toHaveLength(16);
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
});
