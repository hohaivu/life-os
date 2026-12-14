import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
      updateMany: vi.fn(),
    },
    project: {
      findMany: vi.fn(),
    },
    habitLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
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
      findFirst: vi.fn(),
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
    checkIn: { findFirst: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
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

import { runScheduler } from "@/lib/services/scheduler";
import { MCP_TOOL_ANNOTATIONS, type McpToolName } from "@/lib/mcp/tool-meta";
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
      scope: "full",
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

  it("handles OPTIONS with 204, Allow header, and no CORS headers", async () => {
    const res = await OPTIONS(new Request(MCP_URL, { method: "OPTIONS" }));

    expect(res.status).toBe(204);
    expect(res.headers.get("Allow")).toBe("POST, OPTIONS");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("rejects a foreign Origin with 403 before auth runs", async () => {
    const res = await POST(
      makeJsonRpcPost(
        { id: 1, method: "tools/list", params: {} },
        { Origin: "https://evil.example" },
      ),
    );

    expect(res.status).toBe(403);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(mockRequireAuth).not.toHaveBeenCalled();
    const optionsRes = await OPTIONS(
      new Request(MCP_URL, { method: "OPTIONS", headers: { Origin: "https://evil.example" } }),
    );
    expect(optionsRes.status).toBe(403);
  });

  it("accepts an Origin matching the request host or APP_BASE_URL, and a missing Origin", async () => {
    const prevBase = process.env.APP_BASE_URL;
    process.env.APP_BASE_URL = "https://life.example.com";
    try {
      for (const headers of <Record<string, string>[]>[
        { Origin: "http://localhost:3000" },
        { Origin: "https://life.example.com" },
        {},
      ]) {
        const res = await POST(
          makeJsonRpcPost({ id: 1, method: "tools/list", params: {} }, headers),
        );
        expect(res.status).toBe(200);
        expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
      }
    } finally {
      if (prevBase === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = prevBase;
    }
  });

  it("rejects unauthenticated POST with 401, WWW-Authenticate, and JSON-RPC -32001", async () => {
    mockRequireAuth.mockResolvedValueOnce(null);

    const res = await POST(
      makeJsonRpcPost({ id: 1, method: "initialize", params: {} }, { Authorization: "" }),
    );
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe('Bearer realm="life-os-mcp"');
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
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
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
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
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(mockRequireAuth).toHaveBeenCalledWith(expect.any(Request), {
      allowApiToken: true,
      scopeEnforcedByHandler: true,
    });
    expect(json.result.serverInfo).toEqual({ name: "life-os", version: "1.0.0" });
    expect(json.result.capabilities.tools).toBeDefined();
    expect(json.result.capabilities.resources).toBeDefined();
    expect(json.result.capabilities.prompts).toBeDefined();
    expect(json.result.instructions).toContain("PendingAction");
  });

  it("lists all 37 tools via tools/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 2, method: "tools/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const tools = json.result.tools as Array<{
      name: string;
      inputSchema?: { properties?: { kind?: { enum?: string[] } } };
    }>;
    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toHaveLength(37);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "getTodayContext",
        "searchItems",
        "quickCaptureItem",
        "triageChaos",
        "logFrictionless",
        "logFinanceTransaction",
        "findFinanceTransactions",
        "manageFinanceTransaction",
        "manageSavingsGoal",
        "manageRecurringExpense",
        "manageInstallment",
        "manageCoolingOffCart",
        "getSafeToSpend",
        "manageSafeToSpendSetup",
        "completeTask",
        "toggleHabit",
        "manageHabit",
        "logPractice",
        "manageJournal",
        "manageSymptom",
        "manageContact",
        "manageTask",
        "manageReminder",
        "manageItem",
        "manageProject",
        "recallLearning",
        "suggestNextTask",
        "unstickMe",
        "declareBacklogBankruptcy",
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

    const logTool = tools.find((t) => t.name === "logFinanceTransaction");
    expect(logTool?.inputSchema?.properties?.kind?.enum).toEqual([
      "expense",
      "income",
      "saving",
      "transfer",
    ]);

    const manageTool = tools.find((t) => t.name === "manageFinanceTransaction");
    expect(manageTool?.inputSchema?.properties?.kind?.enum).toEqual([
      "income",
      "expense",
      "transfer",
      "saving",
    ]);
  });

  it("annotates every tool from MCP_TOOL_ANNOTATIONS", async () => {
    const res = await POST(makeJsonRpcPost({ id: 2, method: "tools/list", params: {} }));
    const json = await res.json();
    const tools = json.result.tools as Array<{ name: McpToolName; annotations?: unknown }>;

    expect(tools).toHaveLength(Object.keys(MCP_TOOL_ANNOTATIONS).length);
    for (const t of tools) {
      expect(t.annotations).toEqual(MCP_TOOL_ANNOTATIONS[t.name]);
    }
  });

  it("limits a read-scope token to read-only tools and blocks write calls", async () => {
    mockRequireAuth.mockResolvedValue({
      userId: "api-token",
      tokenId: "tok-mcp-read",
      twoFactorVerified: true,
      via: "api-token",
      scope: "read",
    });

    const listRes = await POST(makeJsonRpcPost({ id: 2, method: "tools/list", params: {} }));
    const listJson = await listRes.json();
    const names = (listJson.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "findFinanceTransactions",
        "getFinanceSummary",
        "getSafeToSpend",
        "getTodayContext",
        "listGoalsAndProjects",
        "listPendingActions",
        "recallLearning",
        "searchItems",
        "suggestNextTask",
      ].sort(),
    );

    const callRes = await POST(
      makeJsonRpcPost({
        id: 3,
        method: "tools/call",
        params: { name: "quickCaptureItem", arguments: { title: "Nope", domainKey: "life" } },
      }),
    );
    const callJson = await callRes.json();
    expect(callJson.result?.isError === true || callJson.error !== undefined).toBe(true);
    expect(mockDb.item.create).not.toHaveBeenCalled();

    const resourcesRes = await POST(
      makeJsonRpcPost({ id: 4, method: "resources/list", params: {} }),
    );
    expect((await resourcesRes.json()).result.resources).toHaveLength(6);
    const promptsRes = await POST(makeJsonRpcPost({ id: 5, method: "prompts/list", params: {} }));
    expect((await promptsRes.json()).result.prompts).toHaveLength(7);
  });

  it("returns structuredContent equal to the parsed text for object results", async () => {
    mockDb.pendingAction.findMany.mockResolvedValue([]);
    const res = await POST(
      makeJsonRpcPost({
        id: 6,
        method: "tools/call",
        params: { name: "listPendingActions", arguments: {} },
      }),
    );
    const json = await res.json();

    expect(json.result.content[0].text).toBe(
      JSON.stringify(
        {
          count: 0,
          note: "PendingAction approval and rejection are human-only in the Life OS web UI or Slack.",
          actions: [],
        },
        null,
        2,
      ),
    );
    expect(json.result.structuredContent).toEqual(JSON.parse(json.result.content[0].text));
  });

  it("lists all 6 resources via resources/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 3, method: "resources/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const uris = (json.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    expect(uris).toHaveLength(6);
    expect(uris).toEqual(
      expect.arrayContaining([
        "lifeos://context/today",
        "lifeos://finance/summary",
        "lifeos://actions/pending",
        "lifeos://domains",
        "lifeos://context/now",
        "lifeos://goals/north-star",
      ]),
    );
  });

  it("lists all 7 prompts via prompts/list", async () => {
    const res = await POST(makeJsonRpcPost({ id: 4, method: "prompts/list", params: {} }));
    const json = await res.json();

    expect(res.status).toBe(200);
    const promptNames = (json.result.prompts as Array<{ name: string }>).map((p) => p.name);
    expect(promptNames).toHaveLength(7);
    expect(promptNames).toEqual(
      expect.arrayContaining([
        "morning_briefing",
        "evening_checkin",
        "goal_breakdown",
        "procrastination_rescue",
        "weekly_retrospective",
        "soft_decline_or_catchup",
        "inbox_bankruptcy",
      ]),
    );
  });

  it("reads lifeos://context/now with time, timezone and the calendar-aware suggestion", async () => {
    mockDb.item.findMany.mockResolvedValue([]);
    mockDb.checkIn.findFirst.mockResolvedValueOnce({ id: "c1", energy: 1, valence: null });
    const res = await POST(
      makeJsonRpcPost({ id: 5, method: "resources/read", params: { uri: "lifeos://context/now" } }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result.contents[0].mimeType).toBe("application/json");
    const payload = JSON.parse(json.result.contents[0].text);
    expect(payload).toMatchObject({
      timezone: "Asia/Ho_Chi_Minh",
      main: null,
      light: null,
      intensity: "light",
      freeMinutes: null,
      nextEvent: null,
      energy: 1,
      energySource: "checkIn",
    });
    expect(Number.isNaN(Date.parse(payload.now))).toBe(false);
    expect(mockDb.checkIn.create).not.toHaveBeenCalled();
  });

  it("reads lifeos://goals/north-star: top 3 goals and the projects in their domains", async () => {
    const goal = (id: string, key: string, priority: number) => ({
      id,
      title: `Goal ${id}`,
      content: null,
      domain: { key, name: key },
      project: null,
      priority,
      dueDate: null,
    });
    const project = (id: string, key: string) => ({
      id,
      name: `Project ${id}`,
      description: null,
      domain: { key, name: key },
      status: "active",
      progress: 0,
      _count: { items: 0 },
      targetDate: null,
    });
    mockDb.project.findMany.mockResolvedValueOnce([
      project("p-work", "work"),
      project("p-finance", "finance"),
    ]);
    // Already ordered priority desc by the query
    mockDb.item.findMany.mockResolvedValueOnce([
      goal("g1", "work", 4),
      goal("g2", "life", 3),
      goal("g3", "work", 2),
      goal("g4", "finance", 1),
    ]);

    const res = await POST(
      makeJsonRpcPost({
        id: 6,
        method: "resources/read",
        params: { uri: "lifeos://goals/north-star" },
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.result.contents[0].mimeType).toBe("application/json");
    const payload = JSON.parse(json.result.contents[0].text);
    expect(payload.goals.map((g: { id: string }) => g.id)).toEqual(["g1", "g2", "g3"]);
    expect(payload.projects.map((p: { id: string }) => p.id)).toEqual(["p-work"]);
    expect(mockDb.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { type: "goal", status: "active" },
        orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
      }),
    );
  });

  it("returns weekly_retrospective, soft_decline_or_catchup and inbox_bankruptcy naming only registered tools", async () => {
    // Backticked action and argument names, not tools
    const nonToolNames = new Set([
      "list",
      "dateFrom",
      "dateTo",
      "log_contact",
      'action: "preview"',
      'action: "apply"',
      "undo",
    ]);
    const texts: string[] = [];
    for (const [id, name, args] of [
      [7, "weekly_retrospective", {}],
      [8, "soft_decline_or_catchup", { person: "chị Lan", situation: "lỡ hẹn cà phê" }],
      [9, "inbox_bankruptcy", {}],
    ] as const) {
      const res = await POST(
        makeJsonRpcPost({ id, method: "prompts/get", params: { name, arguments: args } }),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      texts.push(json.result.messages[0].content.text);
    }

    expect(texts[0]).toContain("saveUserMemory");
    expect(texts[1]).toContain("chị Lan");
    expect(texts[1]).toContain("lỡ hẹn cà phê");
    expect(texts[2]).toContain("declareBacklogBankruptcy");
    for (const text of texts) {
      const named = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      expect(named.length).toBeGreaterThan(0);
      for (const toolName of named.filter((n) => !nonToolNames.has(n))) {
        expect(Object.keys(MCP_TOOL_ANNOTATIONS)).toContain(toolName);
      }
    }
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
      where: {
        status: "pending",
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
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

    mockDb.domain.findUnique.mockResolvedValueOnce({ id: "dom-work" });
    mockDb.project.findMany.mockResolvedValueOnce([
      {
        id: "proj-1",
        name: "Launch MCP Server",
        description: "Connect OpenBot",
        color: "#2563eb",
        icon: "rocket",
        domain: { key: "work", name: "Công việc" },
        status: "active",
        progress: 60,
        _count: { items: 3 },
        startDate: new Date("2026-11-01T00:00:00.000Z"),
        targetDate: null,
        completedAt: null,
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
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
    expect(goalsPayload.projects[0]).toEqual({
      id: "proj-1",
      name: "Launch MCP Server",
      description: "Connect OpenBot",
      domain: "work",
      status: "active",
      progress: 60,
      itemCount: 3,
      targetDate: null,
    });
    expect(goalsPayload.goals[0].title).toBe("Ship Life OS MCP");
    expect(mockDb.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "active", domainId: "dom-work" }),
      }),
    );
    expect(mockDb.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ type: "goal", status: "active", domainId: "dom-work" }),
      }),
    );
  });

  describe("Finance MCP tools with stateful persistence & invariants", () => {
    interface StoredFinanceItem {
      id: string;
      type: string;
      title: string;
      status: string;
      domainId: string | null;
      startDate: Date | null;
      dueDate: Date | null;
      metadata: string | null;
      createdAt: Date;
      updatedAt: Date;
    }

    interface StoredFinanceTx {
      id: string;
      kind: string;
      amount: number;
      currency: string;
      category: string;
      note: string | null;
      recurringRule: string | null;
      occurredAt: Date;
      accountId: string | null;
      projectId: string | null;
      createdAt: Date;
      updatedAt: Date;
    }

    // Columns every real FinanceTransaction row carries, for rows pushed straight into the store
    const MOCK_TX_ROW_FIELDS = {
      accountId: null,
      projectId: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };

    interface StoredFinanceBudget {
      id: string;
      month: string;
      category: string;
      limitAmount: number;
      currency: string;
    }

    function installStatefulFinanceDb() {
      const items = new Map<string, StoredFinanceItem>();
      const transactions: StoredFinanceTx[] = [];
      const budgets: StoredFinanceBudget[] = [];
      let itemSeq = 0;
      let txSeq = 0;
      let clockMs = Date.UTC(2026, 9, 1, 0, 0, 0);

      function nextTimestamp() {
        clockMs += 1000;
        return new Date(clockMs);
      }

      function cloneItem(item: StoredFinanceItem): StoredFinanceItem {
        return {
          ...item,
          startDate: item.startDate ? new Date(item.startDate.getTime()) : null,
          dueDate: item.dueDate ? new Date(item.dueDate.getTime()) : null,
          createdAt: new Date(item.createdAt.getTime()),
          updatedAt: new Date(item.updatedAt.getTime()),
        };
      }

      function projectItem(item: StoredFinanceItem, select?: Record<string, boolean>) {
        const cloned = cloneItem(item);
        if (!select) return cloned;
        const selected: Record<string, unknown> = {};
        for (const [key, enabled] of Object.entries(select)) {
          if (enabled && key in cloned) {
            selected[key] = cloned[key as keyof StoredFinanceItem];
          }
        }
        return selected;
      }

      mockDb.domain.findUnique.mockImplementation(async ({ where }: { where: { key: string } }) =>
        where.key === "finance" ? { id: "dom-fin" } : null,
      );

      mockDb.item.create.mockImplementation(
        async ({ data }: { data: Partial<StoredFinanceItem> }) => {
          const now = nextTimestamp();
          const created: StoredFinanceItem = {
            id: data.id ?? `fin-item-${++itemSeq}`,
            type: data.type ?? "finance",
            title: data.title ?? "",
            status: data.status ?? "active",
            domainId: data.domainId ?? null,
            startDate: data.startDate ?? null,
            dueDate: data.dueDate ?? null,
            metadata: data.metadata ?? null,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          items.set(created.id, created);
          return cloneItem(created);
        },
      );

      mockDb.item.findUnique.mockImplementation(
        async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
          const found = items.get(where.id);
          return found ? projectItem(found, select) : null;
        },
      );

      mockDb.item.findMany.mockImplementation(
        async ({
          where,
          orderBy,
          select,
        }: {
          where?: { type?: string; status?: string | { not?: string } };
          orderBy?: { createdAt?: "asc" | "desc" };
          select?: Record<string, boolean>;
        } = {}) => {
          const filtered = Array.from(items.values()).filter((item) => {
            if (where?.type && item.type !== where.type) return false;
            if (typeof where?.status === "string" && item.status !== where.status) return false;
            if (
              where?.status &&
              typeof where.status === "object" &&
              where.status.not &&
              item.status === where.status.not
            ) {
              return false;
            }
            return true;
          });
          if (orderBy?.createdAt === "asc") {
            filtered.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
          } else if (orderBy?.createdAt === "desc") {
            filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          }
          return filtered.map((row) => projectItem(row, select));
        },
      );

      mockDb.item.update.mockImplementation(
        async ({
          where,
          data,
          select,
        }: {
          where: { id: string };
          data: Partial<StoredFinanceItem>;
          select?: Record<string, boolean>;
        }) => {
          const existing = items.get(where.id);
          if (!existing) throw new Error(`Item not found: ${where.id}`);
          const updated: StoredFinanceItem = {
            ...existing,
            ...(data.title !== undefined ? { title: data.title } : {}),
            ...(data.status !== undefined ? { status: data.status } : {}),
            ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
            ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
            ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
            updatedAt: nextTimestamp(),
          };
          items.set(updated.id, updated);
          return projectItem(updated, select);
        },
      );

      mockDb.item.updateMany.mockImplementation(
        async ({
          where,
          data,
        }: {
          where: {
            id?: string;
            type?: string;
            status?: string;
            metadata?: string | null;
            dueDate?: Date | null;
          };
          data: Partial<StoredFinanceItem>;
        }) => {
          let count = 0;
          for (const [id, existing] of items.entries()) {
            if (where.id !== undefined && existing.id !== where.id) continue;
            if (where.type !== undefined && existing.type !== where.type) continue;
            if (where.status !== undefined && existing.status !== where.status) continue;
            if (where.metadata !== undefined && existing.metadata !== where.metadata) continue;
            if (where.dueDate !== undefined) {
              const existingMs = existing.dueDate ? existing.dueDate.getTime() : null;
              const expectedMs = where.dueDate ? where.dueDate.getTime() : null;
              if (existingMs !== expectedMs) continue;
            }
            items.set(id, {
              ...existing,
              ...(data.status !== undefined ? { status: data.status } : {}),
              ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
              ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
              updatedAt: nextTimestamp(),
            });
            count++;
          }
          return { count };
        },
      );

      function cloneTx(tx: StoredFinanceTx): StoredFinanceTx {
        return {
          ...tx,
          occurredAt: new Date(tx.occurredAt.getTime()),
        };
      }

      function projectTx(
        tx: StoredFinanceTx,
        select?: Record<string, boolean>,
        include?: { account?: unknown },
      ) {
        const cloned = cloneTx(tx);
        if (select) {
          const selected: Record<string, unknown> = {};
          for (const [key, enabled] of Object.entries(select)) {
            if (enabled && key in cloned) {
              selected[key] = cloned[key as keyof StoredFinanceTx];
            }
          }
          return selected;
        }
        return include?.account ? { ...cloned, account: null } : cloned;
      }

      type StringFilter = string | { equals?: string; mode?: "insensitive" } | null;

      interface TxWhereFilter {
        kind?: string;
        category?: StringFilter;
        recurringRule?: string | { in?: string[] } | null;
        note?: StringFilter;
        occurredAt?: { gte?: Date; lte?: Date; lt?: Date };
      }

      function matchesPostgresIlike(actual: string, pattern: string): boolean {
        let regexSrc = "^";
        for (let i = 0; i < pattern.length; i++) {
          const ch = pattern[i]!;
          if (ch === "\\" && i + 1 < pattern.length) {
            regexSrc += pattern[++i]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          } else if (ch === "%") {
            regexSrc += ".*";
          } else if (ch === "_") {
            regexSrc += ".";
          } else {
            regexSrc += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          }
        }
        regexSrc += "$";
        return new RegExp(regexSrc, "is").test(actual);
      }

      function matchesStringFilter(
        actual: string | null,
        filter: StringFilter | undefined,
      ): boolean {
        if (filter === undefined) return true;
        if (filter === null || typeof filter === "string") {
          return actual === filter;
        }
        if (filter.equals !== undefined) {
          if (actual === null) return false;
          if (filter.mode === "insensitive") {
            return matchesPostgresIlike(actual, filter.equals);
          }
          return actual === filter.equals;
        }
        return true;
      }

      function matchesTxWhere(tx: StoredFinanceTx, where?: TxWhereFilter): boolean {
        if (!where) return true;
        if (where.kind !== undefined && tx.kind !== where.kind) return false;
        if (!matchesStringFilter(tx.category, where.category)) return false;
        if (where.recurringRule !== undefined) {
          if (where.recurringRule === null || typeof where.recurringRule === "string") {
            if (tx.recurringRule !== where.recurringRule) return false;
          } else if (where.recurringRule.in) {
            if (!tx.recurringRule || !where.recurringRule.in.includes(tx.recurringRule)) {
              return false;
            }
          }
        }
        if (!matchesStringFilter(tx.note, where.note)) return false;
        if (where.occurredAt) {
          if (where.occurredAt.gte && tx.occurredAt < where.occurredAt.gte) return false;
          if (where.occurredAt.lte && tx.occurredAt > where.occurredAt.lte) return false;
          if (where.occurredAt.lt && tx.occurredAt >= where.occurredAt.lt) return false;
        }
        return true;
      }

      mockDb.financeBudget.findMany.mockImplementation(
        async ({ where }: { where?: { month?: string } } = {}) =>
          budgets
            .filter((b) => (where?.month !== undefined ? b.month === where.month : true))
            // DB column defaults for rows created before funds existed
            .map((b) => ({ envelopeType: "category", carryoverAmount: 0, ...b })),
      );
      mockDb.financeBudget.findFirst.mockImplementation(
        async ({
          where,
        }: {
          where?: { month?: string; category?: StringFilter };
        } = {}) =>
          budgets.find(
            (b) =>
              (where?.month !== undefined ? b.month === where.month : true) &&
              matchesStringFilter(b.category, where?.category),
          ) ?? null,
      );
      mockDb.financeAccount.findMany.mockResolvedValue([]);

      mockDb.financeTransaction.create.mockImplementation(
        async ({ data }: { data: Omit<StoredFinanceTx, "id"> }) => {
          if (Number(data.amount) > 999_999_999_999.99) {
            throw new Error("Numeric field overflow for Decimal(14,2)");
          }
          const created: StoredFinanceTx = {
            id: `tx-fin-${++txSeq}`,
            kind: data.kind,
            amount: data.amount,
            currency: data.currency,
            category: data.category,
            note: data.note ?? null,
            recurringRule: data.recurringRule ?? null,
            occurredAt: data.occurredAt,
            accountId: data.accountId ?? null,
            projectId: data.projectId ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          transactions.push(created);
          return { ...created };
        },
      );

      mockDb.financeTransaction.findUnique.mockImplementation(
        async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
          const found = transactions.find((t) => t.id === where.id);
          return found ? projectTx(found, select) : null;
        },
      );

      mockDb.financeTransaction.findMany.mockImplementation(
        async ({
          where,
          orderBy,
          select,
          include,
          take,
        }: {
          where?: TxWhereFilter;
          orderBy?: { occurredAt?: "asc" | "desc" };
          select?: Record<string, boolean>;
          include?: { account?: unknown };
          take?: number;
        } = {}) => {
          const filtered = transactions.filter((tx) => matchesTxWhere(tx, where));
          if (orderBy?.occurredAt === "asc") {
            filtered.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
          } else if (orderBy?.occurredAt === "desc") {
            filtered.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
          }
          const limited = take !== undefined ? filtered.slice(0, take) : filtered;
          return limited.map((row) => projectTx(row, select, include));
        },
      );

      mockDb.financeTransaction.aggregate.mockImplementation(
        async ({ where }: { where?: TxWhereFilter } = {}) => {
          const matching = transactions.filter((tx) => matchesTxWhere(tx, where));
          if (matching.length === 0) return { _sum: { amount: null } };
          const total = matching.reduce((sum, tx) => sum + Number(tx.amount), 0);
          return { _sum: { amount: total } };
        },
      );

      mockDb.financeTransaction.update.mockImplementation(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredFinanceTx> }) => {
          const idx = transactions.findIndex((t) => t.id === where.id);
          if (idx < 0) throw new Error(`Transaction not found: ${where.id}`);
          const existing = transactions[idx]!;
          const updated: StoredFinanceTx = {
            ...existing,
            ...(data.kind !== undefined ? { kind: data.kind } : {}),
            ...(data.amount !== undefined ? { amount: Number(data.amount) } : {}),
            ...(data.currency !== undefined ? { currency: data.currency } : {}),
            ...(data.category !== undefined ? { category: data.category } : {}),
            ...(data.note !== undefined ? { note: data.note } : {}),
            ...(data.recurringRule !== undefined ? { recurringRule: data.recurringRule } : {}),
            ...(data.occurredAt !== undefined ? { occurredAt: data.occurredAt } : {}),
            updatedAt: new Date(),
          };
          transactions[idx] = updated;
          return cloneTx(updated);
        },
      );

      mockDb.financeTransaction.delete.mockImplementation(
        async ({ where }: { where: { id: string } }) => {
          const idx = transactions.findIndex((t) => t.id === where.id);
          if (idx < 0) throw new Error(`Transaction not found: ${where.id}`);
          const [removed] = transactions.splice(idx, 1);
          return cloneTx(removed!);
        },
      );

      mockDb.$transaction.mockImplementation(async <T>(fn: (tx: typeof mockDb) => Promise<T>) => {
        const undoStack: Array<() => void> = [];
        const txClient = {
          ...mockDb,
          item: {
            ...mockDb.item,
            create: async (args: Parameters<typeof mockDb.item.create>[0]) => {
              const created = (await mockDb.item.create(args)) as StoredFinanceItem;
              undoStack.push(() => {
                items.delete(created.id);
              });
              return created;
            },
            update: async (args: Parameters<typeof mockDb.item.update>[0]) => {
              const id = (args as { where: { id: string } }).where.id;
              const prev = items.get(id);
              const prevClone = prev ? cloneItem(prev) : undefined;
              const updated = await mockDb.item.update(args);
              if (prevClone) {
                undoStack.push(() => {
                  items.set(id, prevClone);
                });
              }
              return updated;
            },
            updateMany: async (args: Parameters<typeof mockDb.item.updateMany>[0]) => {
              const beforeSnapshots = new Map<string, StoredFinanceItem>();
              for (const [id, item] of items.entries()) {
                beforeSnapshots.set(id, cloneItem(item));
              }
              const res = (await mockDb.item.updateMany(args)) as { count: number };
              if (res.count > 0) {
                const targetId = (args as { where?: { id?: string } }).where?.id;
                if (targetId && beforeSnapshots.has(targetId)) {
                  const prevClone = beforeSnapshots.get(targetId)!;
                  undoStack.push(() => {
                    items.set(targetId, prevClone);
                  });
                }
              }
              return res;
            },
          },
          financeTransaction: {
            ...mockDb.financeTransaction,
            create: async (args: Parameters<typeof mockDb.financeTransaction.create>[0]) => {
              const created = (await mockDb.financeTransaction.create(args)) as StoredFinanceTx;
              undoStack.push(() => {
                const idx = transactions.findIndex((t) => t.id === created.id);
                if (idx >= 0) transactions.splice(idx, 1);
              });
              return created;
            },
          },
        } as unknown as typeof mockDb;

        try {
          return await fn(txClient);
        } catch (err) {
          for (let i = undoStack.length - 1; i >= 0; i--) {
            undoStack[i]();
          }
          throw err;
        }
      });

      return { items, transactions, budgets };
    }

    it("executes manageSavingsGoal (create, contribute, oldest duplicate-title selection, and archived ID lookup)", async () => {
      const store = installStatefulFinanceDb();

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
      const createdBody = JSON.parse(createJson.result.content[0].text);
      const goalId = createdBody.goal.id as string;
      expect(createdBody).toMatchObject({
        action: "create",
        goal: { id: goalId, target: 50_000_000, current: 10_000_000, percent: 20 },
      });
      const storedAfterCreate = store.items.get(goalId)!;
      expect(storedAfterCreate).toMatchObject({
        title: "Quỹ khẩn cấp",
        type: "finance",
        status: "active",
        domainId: "dom-fin",
      });
      expect(JSON.parse(storedAfterCreate.metadata!)).toEqual({
        kind: "goal",
        target: 50_000_000,
        amount: 50_000_000,
        current: 10_000_000,
        currency: "VND",
      });

      const contribRes = await POST(
        makeJsonRpcPost({
          id: 10,
          method: "tools/call",
          params: {
            name: "manageSavingsGoal",
            arguments: {
              action: "contribute",
              goalId,
              contributeAmount: 5_000_000,
              recordTransaction: true,
            },
          },
        }),
      );
      const contribJson = await contribRes.json();
      expect(contribRes.status).toBe(200);
      expect(contribJson.result.isError).not.toBe(true);
      expect(JSON.parse(store.items.get(goalId)!.metadata!)).toMatchObject({
        current: 15_000_000,
        target: 50_000_000,
      });
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0]).toMatchObject({
        kind: "saving",
        amount: 5_000_000,
        currency: "VND",
        category: "Tiết kiệm",
        note: "Nạp mục tiêu: Quỹ khẩn cấp",
      });
      expect(JSON.parse(contribJson.result.content[0].text)).toMatchObject({
        action: "contribute",
        goal: { id: goalId, current: 15_000_000, percent: 30 },
        transactionId: store.transactions[0].id,
      });

      // Duplicate goal titles remain legal and title lookup selects the oldest match
      const dupOld = await mockDb.item.create({
        data: {
          id: "goal-dup-old",
          type: "finance",
          title: "Emergency fund",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 20_000_000, current: 1_000_000 }),
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      await mockDb.item.create({
        data: {
          id: "goal-dup-new",
          type: "finance",
          title: "Emergency fund",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 40_000_000, current: 2_000_000 }),
          createdAt: new Date("2026-02-01T00:00:00.000Z"),
        },
      });
      const dupUpdateRes = await POST(
        makeJsonRpcPost({
          id: 101,
          method: "tools/call",
          params: {
            name: "manageSavingsGoal",
            arguments: { action: "update", title: "Emergency fund", target: 25_000_000 },
          },
        }),
      );
      const dupUpdateJson = await dupUpdateRes.json();
      expect(dupUpdateJson.result.isError).not.toBe(true);
      expect(JSON.parse(dupUpdateJson.result.content[0].text)).toMatchObject({
        action: "update",
        goal: { id: dupOld.id, target: 25_000_000 },
      });
      expect(JSON.parse(store.items.get("goal-dup-old")!.metadata!).target).toBe(25_000_000);
      expect(JSON.parse(store.items.get("goal-dup-new")!.metadata!).target).toBe(40_000_000);

      // Direct goalId lookup continues to resolve archived goals
      await mockDb.item.create({
        data: {
          id: "goal-arch-1",
          type: "finance",
          title: "Archived Goal",
          status: "archived",
          metadata: JSON.stringify({ kind: "goal", target: 10_000_000, current: 3_000_000 }),
        },
      });
      const archivedLookupRes = await POST(
        makeJsonRpcPost({
          id: 102,
          method: "tools/call",
          params: {
            name: "manageSavingsGoal",
            arguments: { action: "update", goalId: "goal-arch-1", current: 4_000_000 },
          },
        }),
      );
      const archivedLookupJson = await archivedLookupRes.json();
      expect(archivedLookupJson.result.isError).not.toBe(true);
      expect(JSON.parse(store.items.get("goal-arch-1")!.metadata!).current).toBe(4_000_000);
    });

    it("executes item-based manageRecurringExpense (create, update, delete, title errors) and logFinanceTransaction recurringRule", async () => {
      const store = installStatefulFinanceDb();

      const createSubRes = await POST(
        makeJsonRpcPost({
          id: 11,
          method: "tools/call",
          params: {
            name: "manageRecurringExpense",
            arguments: {
              action: "create",
              title: "iCloud",
              amount: 1_200_000,
              recurringRule: "yearly",
              nextDueDate: "2026-12-20T00:00:00.000Z",
            },
          },
        }),
      );
      const createSubJson = await createSubRes.json();
      expect(createSubRes.status).toBe(200);
      expect(createSubJson.result.isError).not.toBe(true);
      const createdSubBody = JSON.parse(createSubJson.result.content[0].text);
      const subId = createdSubBody.subscription.id as string;
      expect(createdSubBody).toMatchObject({
        action: "create",
        subscription: {
          id: subId,
          title: "iCloud",
          category: "Hóa đơn",
          amount: 1_200_000,
          currency: "VND",
          recurringRule: "yearly",
          monthlyEquivalent: 100_000,
          dueDate: "2026-12-20T00:00:00.000Z",
        },
      });

      const updateSubRes = await POST(
        makeJsonRpcPost({
          id: 12,
          method: "tools/call",
          params: {
            name: "manageRecurringExpense",
            arguments: {
              action: "update",
              title: " icloud ",
              newTitle: "Netflix",
              category: "Giải trí",
              amount: 260_000,
              recurringRule: "monthly",
              nextDueDate: "2027-01-05T00:00:00.000Z",
            },
          },
        }),
      );
      const updateSubJson = await updateSubRes.json();
      expect(updateSubRes.status).toBe(200);
      expect(updateSubJson.result.isError).not.toBe(true);
      const persistedSub = store.items.get(subId)!;
      expect(persistedSub.title).toBe("Netflix");
      expect(persistedSub.dueDate?.toISOString()).toBe("2027-01-05T00:00:00.000Z");
      expect(JSON.parse(persistedSub.metadata!)).toEqual({
        kind: "subscription",
        amount: 260_000,
        currency: "VND",
        recurring: "monthly",
        category: "Giải trí",
      });
      expect(JSON.parse(updateSubJson.result.content[0].text)).toMatchObject({
        action: "update",
        subscription: {
          id: subId,
          title: "Netflix",
          category: "Giải trí",
          amount: 260_000,
          recurringRule: "monthly",
          monthlyEquivalent: 260_000,
          dueDate: "2027-01-05T00:00:00.000Z",
        },
      });

      const deleteSubRes = await POST(
        makeJsonRpcPost({
          id: 13,
          method: "tools/call",
          params: {
            name: "manageRecurringExpense",
            arguments: { action: "delete", subscriptionId: subId },
          },
        }),
      );
      const deleteSubJson = await deleteSubRes.json();
      expect(deleteSubRes.status).toBe(200);
      expect(store.items.get(subId)?.status).toBe("archived");
      expect(JSON.parse(deleteSubJson.result.content[0].text)).toMatchObject({
        action: "delete",
        deleted: true,
        id: subId,
        title: "Netflix",
      });

      // Missing and duplicate title lookups throw descriptive errors
      const missingSubRes = await POST(
        makeJsonRpcPost({
          id: 131,
          method: "tools/call",
          params: {
            name: "manageRecurringExpense",
            arguments: { action: "delete", title: "Missing Sub" },
          },
        }),
      );
      const missingSubJson = await missingSubRes.json();
      expect(missingSubJson.result.isError).toBe(true);
      expect(missingSubJson.result.content[0].text).toContain("Subscription not found.");

      await mockDb.item.create({
        data: {
          id: "sub-dup-1",
          type: "finance",
          title: "Spotify",
          status: "active",
          metadata: JSON.stringify({ kind: "subscription", amount: 59_000, recurring: "monthly" }),
        },
      });
      await mockDb.item.create({
        data: {
          id: "sub-dup-2",
          type: "finance",
          title: "spotify",
          status: "active",
          metadata: JSON.stringify({ kind: "subscription", amount: 59_000, recurring: "monthly" }),
        },
      });
      const dupSubRes = await POST(
        makeJsonRpcPost({
          id: 132,
          method: "tools/call",
          params: {
            name: "manageRecurringExpense",
            arguments: { action: "update", title: "Spotify", amount: 65_000 },
          },
        }),
      );
      const dupSubJson = await dupSubRes.json();
      expect(dupSubJson.result.isError).toBe(true);
      expect(dupSubJson.result.content[0].text).toContain("Multiple subscriptions match title");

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
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0]).toMatchObject({
        kind: "expense",
        amount: 500_000,
        category: "Gym",
        recurringRule: "monthly",
      });
      expect(JSON.parse(logJson.result.content[0].text)).toMatchObject({
        logged: true,
        transaction: { id: store.transactions[0].id, recurringRule: "monthly" },
      });
    });

    async function callMcpTool(id: number, name: string, args: Record<string, unknown>) {
      const res = await POST(
        makeJsonRpcPost({
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      );
      expect(res.status).toBe(200);
      return res.json();
    }

    it("accepts legacy occurredAt and transactionId aliases, respects primary field precedence, and defaults dueDate to now", async () => {
      const store = installStatefulFinanceDb();

      const createJson = await callMcpTool(150, "manageRecurringExpense", {
        action: "create",
        title: "iCloud",
        amount: 79_000,
        recurringRule: "monthly",
        occurredAt: "2026-12-28T09:00:00+07:00",
      });
      expect(createJson.result.isError).not.toBe(true);
      const createdBody = JSON.parse(createJson.result.content[0].text);
      const subId = createdBody.subscription.id as string;
      expect(createdBody.subscription.dueDate).toBe("2026-12-28T02:00:00.000Z");
      expect(store.items.get(subId)?.dueDate?.toISOString()).toBe("2026-12-28T02:00:00.000Z");
      expect("warning" in createdBody).toBe(false);
      expect("duplicates" in createdBody).toBe(false);

      const updateByAliasJson = await callMcpTool(151, "manageRecurringExpense", {
        action: "update",
        transactionId: subId,
        title: "iCloud+",
        occurredAt: "2027-01-28T09:00:00+07:00",
      });
      expect(updateByAliasJson.result.isError).not.toBe(true);
      const updatedByAliasBody = JSON.parse(updateByAliasJson.result.content[0].text);
      expect(updatedByAliasBody.subscription).toMatchObject({
        id: subId,
        title: "iCloud+",
        dueDate: "2027-01-28T02:00:00.000Z",
      });
      expect(store.items.get(subId)?.title).toBe("iCloud+");
      expect(store.items.get(subId)?.dueDate?.toISOString()).toBe("2027-01-28T02:00:00.000Z");

      const beforeNowMs = Date.now();
      const defaultDueJson = await callMcpTool(152, "manageRecurringExpense", {
        action: "create",
        title: "Default Due Sub",
        amount: 50_000,
        recurringRule: "monthly",
      });
      const afterNowMs = Date.now();
      expect(defaultDueJson.result.isError).not.toBe(true);
      const defaultDueBody = JSON.parse(defaultDueJson.result.content[0].text);
      const defaultDueId = defaultDueBody.subscription.id as string;
      const defaultDueMs = Date.parse(defaultDueBody.subscription.dueDate as string);
      expect(defaultDueMs).toBeGreaterThanOrEqual(beforeNowMs);
      expect(defaultDueMs).toBeLessThanOrEqual(afterNowMs);

      const createPrecedenceJson = await callMcpTool(153, "manageRecurringExpense", {
        action: "create",
        title: "Precedence Sub",
        amount: 100_000,
        recurringRule: "monthly",
        nextDueDate: "2026-11-15T00:00:00.000Z",
        occurredAt: "2026-12-28T09:00:00+07:00",
      });
      expect(createPrecedenceJson.result.isError).not.toBe(true);
      expect(JSON.parse(createPrecedenceJson.result.content[0].text).subscription.dueDate).toBe(
        "2026-11-15T00:00:00.000Z",
      );

      const updatePrecedenceJson = await callMcpTool(154, "manageRecurringExpense", {
        action: "update",
        subscriptionId: subId,
        transactionId: defaultDueId,
        nextDueDate: "2027-03-01T00:00:00.000Z",
        occurredAt: "2027-04-01T00:00:00.000Z",
      });
      expect(updatePrecedenceJson.result.isError).not.toBe(true);
      expect(JSON.parse(updatePrecedenceJson.result.content[0].text).subscription).toMatchObject({
        id: subId,
        dueDate: "2027-03-01T00:00:00.000Z",
      });
      expect(store.items.get(defaultDueId)?.dueDate?.getTime()).toBe(defaultDueMs);

      const createDateOnlyJson = await callMcpTool(1540, "manageRecurringExpense", {
        action: "create",
        title: "NYT",
        amount: 10,
        currency: "USD",
        recurringRule: "monthly",
        nextDueDate: "2026-12-15",
      });
      expect(createDateOnlyJson.result.isError).not.toBe(true);
      const createdDateOnlyBody = JSON.parse(createDateOnlyJson.result.content[0].text);
      const dateOnlySubId = createdDateOnlyBody.subscription.id as string;
      expect(createdDateOnlyBody.subscription.dueDate).toBe("2026-12-15T12:00:00.000Z");
      expect(store.items.get(dateOnlySubId)?.dueDate?.toISOString()).toBe(
        "2026-12-15T12:00:00.000Z",
      );

      const updateDateOnlyJson = await callMcpTool(1541, "manageRecurringExpense", {
        action: "update",
        subscriptionId: dateOnlySubId,
        nextDueDate: "2027-01-15",
      });
      expect(updateDateOnlyJson.result.isError).not.toBe(true);
      expect(JSON.parse(updateDateOnlyJson.result.content[0].text).subscription.dueDate).toBe(
        "2027-01-15T12:00:00.000Z",
      );
      expect(store.items.get(dateOnlySubId)?.dueDate?.toISOString()).toBe(
        "2027-01-15T12:00:00.000Z",
      );

      const deleteByAliasJson = await callMcpTool(155, "manageRecurringExpense", {
        action: "delete",
        transactionId: subId,
      });
      expect(deleteByAliasJson.result.isError).not.toBe(true);
      expect(JSON.parse(deleteByAliasJson.result.content[0].text)).toMatchObject({
        action: "delete",
        deleted: true,
        id: subId,
      });
      expect(store.items.get(subId)?.status).toBe("archived");
    });

    it("redirects FinanceTransaction IDs to manageFinanceTransaction on update/delete while keeping unknown IDs as Subscription not found.", async () => {
      const store = installStatefulFinanceDb();

      const ordinaryTx = await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 120_000,
          currency: "VND",
          category: "Food",
          note: "Lunch",
          recurringRule: null,
          occurredAt: new Date("2026-12-10T05:00:00.000Z"),
        },
      });

      const deleteTxErrJson = await callMcpTool(156, "manageRecurringExpense", {
        action: "delete",
        transactionId: ordinaryTx.id,
      });
      expect(deleteTxErrJson.result.isError).toBe(true);
      expect(deleteTxErrJson.result.content[0].text).toBe(
        `${ordinaryTx.id} is a finance transaction, not a subscription. Use manageFinanceTransaction to update or delete it; use manageRecurringExpense list to see subscriptions.`,
      );

      const updateTxErrJson = await callMcpTool(157, "manageRecurringExpense", {
        action: "update",
        subscriptionId: ordinaryTx.id,
        amount: 200_000,
      });
      expect(updateTxErrJson.result.isError).toBe(true);
      expect(updateTxErrJson.result.content[0].text).toContain("manageFinanceTransaction");

      expect(mockDb.financeTransaction.update).not.toHaveBeenCalled();
      expect(mockDb.financeTransaction.delete).not.toHaveBeenCalled();
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0]?.amount).toBe(120_000);

      const unknownErrJson = await callMcpTool(158, "manageRecurringExpense", {
        action: "delete",
        transactionId: "non-existent-id",
      });
      expect(unknownErrJson.result.isError).toBe(true);
      expect(unknownErrJson.result.content[0].text).toBe("Subscription not found.");
    });

    it("lists active subscriptions via manageRecurringExpense list matching getFinanceSummary output", async () => {
      installStatefulFinanceDb();

      await callMcpTool(159, "manageRecurringExpense", {
        action: "create",
        title: "iCloud",
        amount: 79_000,
        recurringRule: "monthly",
        nextDueDate: "2026-12-28T02:00:00.000Z",
      });
      const archivedCreateJson = await callMcpTool(160, "manageRecurringExpense", {
        action: "create",
        title: "Archived Sub",
        amount: 150_000,
        recurringRule: "monthly",
      });
      const archivedId = JSON.parse(archivedCreateJson.result.content[0].text).subscription
        .id as string;
      await callMcpTool(161, "manageRecurringExpense", {
        action: "delete",
        subscriptionId: archivedId,
      });
      await callMcpTool(162, "manageInstallment", {
        action: "create",
        title: "Laptop",
        total: 12_000_000,
        months: 6,
        startDate: "2026-12-01",
      });

      const listJson = await callMcpTool(163, "manageRecurringExpense", { action: "list" });
      expect(listJson.result.isError).not.toBe(true);
      const listBody = JSON.parse(listJson.result.content[0].text);
      expect(listBody.action).toBe("list");
      expect(listBody.count).toBe(1);
      expect(listBody.subscriptions).toHaveLength(1);
      expect(listBody.subscriptions[0]?.title).toBe("iCloud");

      const summaryJson = await callMcpTool(164, "getFinanceSummary", { month: "2026-12" });
      expect(summaryJson.result.isError).not.toBe(true);
      const summaryBody = JSON.parse(summaryJson.result.content[0].text);
      expect(listBody.subscriptions).toEqual(summaryBody.subscriptions);
    });

    it("matches manageRecurringExpense list and getFinanceSummary currency for a legacy Item lacking currency when session and primary-user preferences differ", async () => {
      installStatefulFinanceDb();

      mockRequireAuth.mockResolvedValue({
        userId: "user-2",
        twoFactorVerified: true,
        via: "session",
        scope: "full",
      });
      mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
      mockDb.setting.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id === "prefs-user-1") {
          return {
            id: "prefs-user-1",
            value: JSON.stringify({ currency: "VND", timezone: "Asia/Ho_Chi_Minh" }),
          };
        }
        if (where.id === "prefs-user-2") {
          return {
            id: "prefs-user-2",
            value: JSON.stringify({ currency: "USD", timezone: "UTC" }),
          };
        }
        return null;
      });

      await mockDb.item.create({
        data: {
          id: "legacy-sub-no-currency",
          type: "finance",
          title: "Cloud Storage",
          status: "active",
          dueDate: new Date("2026-12-20T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "expense",
            subscription: true,
            recurring: "monthly",
            amount: 15.99,
            category: "Cloud",
          }),
        },
      });

      const listJson = await callMcpTool(265, "manageRecurringExpense", { action: "list" });
      expect(listJson.result.isError).not.toBe(true);
      const listBody = JSON.parse(listJson.result.content[0].text);

      const summaryJson = await callMcpTool(266, "getFinanceSummary", { month: "2026-12" });
      expect(summaryJson.result.isError).not.toBe(true);
      const summaryBody = JSON.parse(summaryJson.result.content[0].text);

      expect(listBody.subscriptions).toHaveLength(1);
      expect(listBody.subscriptions[0]).toMatchObject({
        id: "legacy-sub-no-currency",
        title: "Cloud Storage",
        currency: "USD",
      });
      expect(summaryBody.currency).toBe("USD");
      expect(listBody.subscriptions).toEqual(summaryBody.subscriptions);
    });

    it("warns without blocking when creating a subscription with a matching subscription or legacy recurring transaction title", async () => {
      const store = installStatefulFinanceDb();

      const firstJson = await callMcpTool(165, "manageRecurringExpense", {
        action: "create",
        title: "Netflix",
        amount: 260_000,
        recurringRule: "monthly",
      });
      expect(firstJson.result.isError).not.toBe(true);
      const firstBody = JSON.parse(firstJson.result.content[0].text);
      const firstId = firstBody.subscription.id as string;
      expect("warning" in firstBody).toBe(false);
      expect("duplicates" in firstBody).toBe(false);

      const secondJson = await callMcpTool(166, "manageRecurringExpense", {
        action: "create",
        title: " netflix ",
        amount: 280_000,
        recurringRule: "monthly",
      });
      expect(secondJson.result.isError).not.toBe(true);
      const secondBody = JSON.parse(secondJson.result.content[0].text);
      const secondId = secondBody.subscription.id as string;
      expect(secondId).not.toBe(firstId);
      expect(store.items.size).toBe(2);
      expect(secondBody.warning).toContain("Same-title recurring items already exist:");
      expect(secondBody.duplicates).toEqual([
        { id: firstId, title: "Netflix", source: "subscription" },
      ]);

      const legacyTx = await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 59_000,
          currency: "VND",
          category: "Music",
          note: "Spotify",
          recurringRule: "monthly",
          occurredAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      });
      await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 500_000,
          currency: "VND",
          category: "Health",
          note: "Gym",
          recurringRule: null,
          occurredAt: new Date("2026-12-02T00:00:00.000Z"),
        },
      });

      const spotifyJson = await callMcpTool(167, "manageRecurringExpense", {
        action: "create",
        title: "spotify",
        amount: 59_000,
        recurringRule: "monthly",
      });
      expect(spotifyJson.result.isError).not.toBe(true);
      const spotifyBody = JSON.parse(spotifyJson.result.content[0].text);
      expect(spotifyBody.warning).toContain("Same-title recurring items already exist:");
      expect(spotifyBody.duplicates).toEqual([
        { id: legacyTx.id, title: "Spotify", source: "legacyTransaction" },
      ]);

      const gymJson = await callMcpTool(168, "manageRecurringExpense", {
        action: "create",
        title: "Gym",
        amount: 500_000,
        recurringRule: "monthly",
      });
      expect(gymJson.result.isError).not.toBe(true);
      const gymBody = JSON.parse(gymJson.result.content[0].text);
      expect("warning" in gymBody).toBe(false);
      expect("duplicates" in gymBody).toBe(false);
    });

    it("updates ordinary finance transactions partially with round-trip read and hard-deletes ordinary and legacy rows without touching Item", async () => {
      const store = installStatefulFinanceDb();

      const usdTx = await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 12.5,
          currency: "USD",
          category: "Software",
          note: "Initial note",
          recurringRule: "one-time",
          occurredAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });
      const legacyTx = await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 79_000,
          currency: "VND",
          category: "Cloud",
          note: "iCloud",
          recurringRule: "monthly",
          occurredAt: new Date("2026-12-08T02:00:00.000Z"),
        },
      });

      const updateJson = await callMcpTool(169, "manageFinanceTransaction", {
        action: "update",
        transactionId: usdTx.id,
        amount: 25,
        occurredAt: "2026-12-10T15:30:00.000Z",
        note: "Updated note",
      });
      expect(updateJson.result.isError).not.toBe(true);
      expect(JSON.parse(updateJson.result.content[0].text)).toEqual({
        action: "update",
        transaction: {
          id: usdTx.id,
          kind: "expense",
          amount: 25,
          currency: "USD",
          category: "Software",
          note: "Updated note",
          recurringRule: "one-time",
          occurredAt: "2026-12-10T15:30:00.000Z",
        },
      });

      const clearJson = await callMcpTool(170, "manageFinanceTransaction", {
        action: "update",
        transactionId: usdTx.id,
        note: null,
        recurringRule: null,
      });
      expect(clearJson.result.isError).not.toBe(true);
      expect(JSON.parse(clearJson.result.content[0].text)).toEqual({
        action: "update",
        transaction: {
          id: usdTx.id,
          kind: "expense",
          amount: 25,
          currency: "USD",
          category: "Software",
          note: null,
          recurringRule: null,
          occurredAt: "2026-12-10T15:30:00.000Z",
        },
      });

      expect(mockDb.item.findUnique).not.toHaveBeenCalled();
      expect(mockDb.item.findMany).not.toHaveBeenCalled();
      expect(mockDb.item.create).not.toHaveBeenCalled();
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(mockDb.item.updateMany).not.toHaveBeenCalled();

      const summaryAfterUpdateJson = await callMcpTool(171, "getFinanceSummary", {
        month: "2026-12",
      });
      expect(summaryAfterUpdateJson.result.isError).not.toBe(true);
      const summaryAfterUpdateBody = JSON.parse(summaryAfterUpdateJson.result.content[0].text);
      expect(summaryAfterUpdateBody.transactions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: usdTx.id,
            kind: "expense",
            amount: 25,
            currency: "USD",
            category: "Software",
            note: null,
            recurringRule: null,
            occurredAt: "2026-12-10T15:30:00.000Z",
          }),
        ]),
      );

      mockDb.item.findUnique.mockClear();
      mockDb.item.findMany.mockClear();
      mockDb.item.create.mockClear();
      mockDb.item.update.mockClear();
      mockDb.item.updateMany.mockClear();

      const deleteUsdJson = await callMcpTool(172, "manageFinanceTransaction", {
        action: "delete",
        transactionId: usdTx.id,
      });
      expect(deleteUsdJson.result.isError).not.toBe(true);
      expect(JSON.parse(deleteUsdJson.result.content[0].text)).toEqual({
        action: "delete",
        deleted: true,
        id: usdTx.id,
        kind: "expense",
        amount: 25,
        category: "Software",
        note: null,
        occurredAt: "2026-12-10T15:30:00.000Z",
      });

      const deleteLegacyJson = await callMcpTool(173, "manageFinanceTransaction", {
        action: "delete",
        transactionId: legacyTx.id,
      });
      expect(deleteLegacyJson.result.isError).not.toBe(true);
      expect(JSON.parse(deleteLegacyJson.result.content[0].text)).toEqual({
        action: "delete",
        deleted: true,
        id: legacyTx.id,
        kind: "expense",
        amount: 79_000,
        category: "Cloud",
        note: "iCloud",
        occurredAt: "2026-12-08T02:00:00.000Z",
      });

      expect(store.transactions).toHaveLength(0);
      expect(mockDb.item.findUnique).not.toHaveBeenCalled();
      expect(mockDb.item.findMany).not.toHaveBeenCalled();
      expect(mockDb.item.create).not.toHaveBeenCalled();
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(mockDb.item.updateMany).not.toHaveBeenCalled();

      const summaryAfterDeleteJson = await callMcpTool(174, "getFinanceSummary", {
        month: "2026-12",
      });
      expect(summaryAfterDeleteJson.result.isError).not.toBe(true);
      expect(JSON.parse(summaryAfterDeleteJson.result.content[0].text).transactions).toEqual([]);
    });

    it("returns isError for unknown transaction IDs and invalid occurredAt without mutating rows or Item", async () => {
      const store = installStatefulFinanceDb();

      const existingTx = await mockDb.financeTransaction.create({
        data: {
          kind: "expense",
          amount: 150_000,
          currency: "VND",
          category: "Food",
          note: "Lunch",
          recurringRule: null,
          occurredAt: new Date("2026-12-11T05:00:00.000Z"),
        },
      });

      const deleteMissingJson = await callMcpTool(175, "manageFinanceTransaction", {
        action: "delete",
        transactionId: "missing-tx-id",
      });
      expect(deleteMissingJson.result.isError).toBe(true);
      expect(deleteMissingJson.result.content[0].text).toBe("Transaction not found.");
      expect(deleteMissingJson.result.content[0].text).not.toContain("deleted");
      expect(mockDb.financeTransaction.delete).not.toHaveBeenCalled();

      const updateMissingJson = await callMcpTool(176, "manageFinanceTransaction", {
        action: "update",
        transactionId: "missing-tx-id",
        amount: 200_000,
      });
      expect(updateMissingJson.result.isError).toBe(true);
      expect(updateMissingJson.result.content[0].text).toBe("Transaction not found.");
      expect(mockDb.financeTransaction.update).not.toHaveBeenCalled();

      for (const badDate of [
        "not-a-date",
        "",
        "2026-02-30",
        "2026-02-29",
        "2026-04-31T10:00:00Z",
        "2026-02-30T10:00:00+07:00",
        "2026-12-10T25:00:00Z",
      ]) {
        const badDateJson = await callMcpTool(177, "manageFinanceTransaction", {
          action: "update",
          transactionId: existingTx.id,
          occurredAt: badDate,
          amount: 999_000,
        });
        expect(badDateJson.result.isError).toBe(true);
        expect(badDateJson.result.content[0].text).toBe("Invalid occurredAt date");
      }

      for (const { amount, error } of [
        { amount: 0.001, error: "Transaction 'amount' must have at most 2 decimal places." },
        { amount: 12.345, error: "Transaction 'amount' must have at most 2 decimal places." },
        {
          amount: 1_000_000_000_000,
          error: "Transaction 'amount' must be a positive number up to 999999999999.99.",
        },
      ]) {
        const badAmountJson = await callMcpTool(178, "manageFinanceTransaction", {
          action: "update",
          transactionId: existingTx.id,
          amount,
        });
        expect(badAmountJson.result.isError).toBe(true);
        expect(badAmountJson.result.content[0].text).toBe(error);
      }

      expect(mockDb.financeTransaction.update).not.toHaveBeenCalled();
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0]?.amount).toBe(150_000);
      expect(store.transactions[0]?.occurredAt.toISOString()).toBe("2026-12-11T05:00:00.000Z");
      expect(mockDb.item.findUnique).not.toHaveBeenCalled();
      expect(mockDb.item.findMany).not.toHaveBeenCalled();
      expect(mockDb.item.create).not.toHaveBeenCalled();
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(mockDb.item.updateMany).not.toHaveBeenCalled();

      const dateOnlyJson = await callMcpTool(179, "manageFinanceTransaction", {
        action: "update",
        transactionId: existingTx.id,
        occurredAt: "2026-12-15",
        amount: 0.01,
      });
      expect(dateOnlyJson.result.isError).not.toBe(true);
      expect(JSON.parse(dateOnlyJson.result.content[0].text)).toMatchObject({
        action: "update",
        transaction: {
          id: existingTx.id,
          amount: 0.01,
          occurredAt: "2026-12-15T00:00:00.000Z",
        },
      });
      expect(mockDb.item.findMany).not.toHaveBeenCalled();

      const minSummaryJson = await callMcpTool(180, "getFinanceSummary", { month: "2026-12" });
      expect(minSummaryJson.result.isError).not.toBe(true);
      expect(JSON.parse(minSummaryJson.result.content[0].text).transactions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: existingTx.id,
            amount: 0.01,
            occurredAt: "2026-12-15T00:00:00.000Z",
          }),
        ]),
      );

      mockDb.item.findMany.mockClear();
      const offsetMaxJson = await callMcpTool(181, "manageFinanceTransaction", {
        action: "update",
        transactionId: existingTx.id,
        occurredAt: "2026-12-10T15:30:00+07:00",
        amount: 999_999_999_999.99,
      });
      expect(offsetMaxJson.result.isError).not.toBe(true);
      expect(JSON.parse(offsetMaxJson.result.content[0].text)).toMatchObject({
        action: "update",
        transaction: {
          id: existingTx.id,
          amount: 999_999_999_999.99,
          occurredAt: "2026-12-10T08:30:00.000Z",
        },
      });
      expect(mockDb.item.findMany).not.toHaveBeenCalled();

      const maxSummaryJson = await callMcpTool(182, "getFinanceSummary", { month: "2026-12" });
      expect(maxSummaryJson.result.isError).not.toBe(true);
      expect(JSON.parse(maxSummaryJson.result.content[0].text).transactions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: existingTx.id,
            amount: 999_999_999_999.99,
            occurredAt: "2026-12-10T08:30:00.000Z",
          }),
        ]),
      );

      mockDb.item.findMany.mockClear();
      const leapDayJson = await callMcpTool(183, "manageFinanceTransaction", {
        action: "update",
        transactionId: existingTx.id,
        occurredAt: "2024-02-29",
      });
      expect(leapDayJson.result.isError).not.toBe(true);
      expect(JSON.parse(leapDayJson.result.content[0].text)).toMatchObject({
        action: "update",
        transaction: {
          id: existingTx.id,
          occurredAt: "2024-02-29T00:00:00.000Z",
        },
      });

      expect(mockDb.item.findUnique).not.toHaveBeenCalled();
      expect(mockDb.item.findMany).not.toHaveBeenCalled();
      expect(mockDb.item.create).not.toHaveBeenCalled();
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(mockDb.item.updateMany).not.toHaveBeenCalled();
    });

    it("executes manageInstallment (create, list, pay, done guard, update, archive, overflow validation, and concurrent pay protection)", async () => {
      const store = installStatefulFinanceDb();

      const createRes = await POST(
        makeJsonRpcPost({
          id: 15,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "create",
              title: "iPhone 17",
              provider: "Home Credit",
              total: 12_000_000,
              months: 3,
              startDate: "2026-10-15T00:00:00.000Z",
              paidCount: 1,
            },
          },
        }),
      );
      const createJson = await createRes.json();
      expect(createRes.status).toBe(200);
      expect(createJson.result.isError).not.toBe(true);
      const createBody = JSON.parse(createJson.result.content[0].text);
      const instId = createBody.installment.id as string;
      const persistedAfterCreate = store.items.get(instId)!;
      expect("recurring" in JSON.parse(persistedAfterCreate.metadata!)).toBe(false);
      expect(persistedAfterCreate.status).toBe("active");
      expect(persistedAfterCreate.dueDate?.toISOString()).toBe("2026-11-15T00:00:00.000Z");
      expect(createBody).toMatchObject({
        action: "create",
        installment: {
          id: instId,
          title: "iPhone 17",
          provider: "Home Credit",
          total: 12_000_000,
          months: 3,
          paidCount: 1,
          remainingCount: 2,
          monthlyAmount: 4_000_000,
          remainingAmount: 8_000_000,
          dueDate: "2026-11-15T00:00:00.000Z",
        },
      });

      const listRes = await POST(
        makeJsonRpcPost({
          id: 16,
          method: "tools/call",
          params: { name: "manageInstallment", arguments: { action: "list" } },
        }),
      );
      const listJson = await listRes.json();
      expect(listJson.result.isError).not.toBe(true);
      expect(JSON.parse(listJson.result.content[0].text)).toMatchObject({
        action: "list",
        count: 1,
        installments: [{ id: instId, paidCount: 1, remainingCount: 2 }],
      });

      // Pay period 2 -> persists paidCount=2, dueDate=2026-12-15, and logs 1 expense
      const payRes = await POST(
        makeJsonRpcPost({
          id: 17,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "pay", installmentId: instId },
          },
        }),
      );
      const payJson = await payRes.json();
      expect(payJson.result.isError).not.toBe(true);
      const persistedAfterPay2 = store.items.get(instId)!;
      expect(persistedAfterPay2.status).toBe("active");
      expect(persistedAfterPay2.dueDate?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
      expect(JSON.parse(persistedAfterPay2.metadata!)).toMatchObject({ paidCount: 2 });
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0]).toMatchObject({
        kind: "expense",
        amount: 4_000_000,
        currency: "VND",
        category: "Trả góp",
        note: "iPhone 17",
      });
      expect(JSON.parse(payJson.result.content[0].text)).toMatchObject({
        action: "pay",
        transactionId: store.transactions[0].id,
        installment: {
          id: instId,
          paidCount: 2,
          remainingCount: 1,
          dueDate: "2026-12-15T00:00:00.000Z",
        },
      });

      // Final pay with logTransaction: false -> sets status "done", dueDate null, creates NO transaction
      const finalPayRes = await POST(
        makeJsonRpcPost({
          id: 18,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "pay", installmentId: instId, logTransaction: false },
          },
        }),
      );
      const finalPayJson = await finalPayRes.json();
      expect(finalPayJson.result.isError).not.toBe(true);
      expect(store.transactions).toHaveLength(1);
      const persistedAfterPay3 = store.items.get(instId)!;
      expect(persistedAfterPay3.status).toBe("done");
      expect(persistedAfterPay3.dueDate).toBeNull();
      expect(JSON.parse(persistedAfterPay3.metadata!)).toMatchObject({ paidCount: 3 });
      expect(JSON.parse(finalPayJson.result.content[0].text)).toMatchObject({
        action: "pay",
        transactionId: null,
        installment: {
          id: instId,
          paidCount: 3,
          remainingCount: 0,
          remainingAmount: 0,
          dueDate: null,
        },
      });

      // Paying again once done throws and mutates nothing
      const overpayRes = await POST(
        makeJsonRpcPost({
          id: 19,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "pay", installmentId: instId },
          },
        }),
      );
      const overpayJson = await overpayRes.json();
      expect(overpayJson.result.isError).toBe(true);
      expect(overpayJson.result.content[0].text).toContain("Installment already fully paid.");
      expect(JSON.parse(store.items.get(instId)!.metadata!).paidCount).toBe(3);
      expect(store.transactions).toHaveLength(1);

      // Update clamps persisted paidCount <= months and keeps status/dueDate consistent
      const updateInstRes = await POST(
        makeJsonRpcPost({
          id: 20,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "update",
              installmentId: instId,
              newTitle: "iPhone 17 Pro",
              months: 2,
            },
          },
        }),
      );
      const updateInstJson = await updateInstRes.json();
      expect(updateInstJson.result.isError).not.toBe(true);
      const persistedAfterUpdate = store.items.get(instId)!;
      expect(persistedAfterUpdate.title).toBe("iPhone 17 Pro");
      expect(persistedAfterUpdate.status).toBe("done");
      expect(persistedAfterUpdate.dueDate).toBeNull();
      expect(JSON.parse(persistedAfterUpdate.metadata!)).toMatchObject({
        months: 2,
        paidCount: 2,
      });
      expect(JSON.parse(updateInstJson.result.content[0].text)).toMatchObject({
        action: "update",
        installment: {
          id: instId,
          title: "iPhone 17 Pro",
          months: 2,
          paidCount: 2,
          remainingCount: 0,
        },
      });

      const archiveInstRes = await POST(
        makeJsonRpcPost({
          id: 21,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "archive", installmentId: instId },
          },
        }),
      );
      const archiveInstJson = await archiveInstRes.json();
      expect(archiveInstJson.result.isError).not.toBe(true);
      expect(store.items.get(instId)?.status).toBe("archived");
      expect(JSON.parse(archiveInstJson.result.content[0].text)).toMatchObject({
        action: "archive",
        archived: true,
        installment: { id: instId },
      });

      // Excessive Decimal(14,2) amount refuses default pay before marking installment paid
      const hugeCreateRes = await POST(
        makeJsonRpcPost({
          id: 22,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "create",
              title: "Mega Loan",
              total: 2_000_000_000_000,
              months: 2,
              amount: 1_000_000_000_000,
              startDate: "2026-03-01",
            },
          },
        }),
      );
      const hugeId = JSON.parse((await hugeCreateRes.json()).result.content[0].text).installment
        .id as string;
      const hugePayFail = await POST(
        makeJsonRpcPost({
          id: 23,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "pay", installmentId: hugeId },
          },
        }),
      );
      const hugePayFailJson = await hugePayFail.json();
      expect(hugePayFailJson.result.isError).toBe(true);
      expect(JSON.parse(store.items.get(hugeId)!.metadata!).paidCount).toBe(0);
      expect(store.items.get(hugeId)?.dueDate?.toISOString()).toBe("2026-03-01T12:00:00.000Z");
      expect(store.transactions).toHaveLength(1);

      const hugePayUnlogged = await POST(
        makeJsonRpcPost({
          id: 24,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: { action: "pay", installmentId: hugeId, logTransaction: false },
          },
        }),
      );
      const hugePayUnloggedJson = await hugePayUnlogged.json();
      expect(hugePayUnloggedJson.result.isError).not.toBe(true);
      expect(JSON.parse(store.items.get(hugeId)!.metadata!).paidCount).toBe(1);
      expect(store.items.get(hugeId)?.dueDate?.toISOString()).toBe("2026-04-01T12:00:00.000Z");

      // Overlapping concurrent pays at paidCount=2 of 3 commit only once and log strictly one expense
      const raceCreateRes = await POST(
        makeJsonRpcPost({
          id: 25,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "create",
              title: "Concurrent Loan",
              total: 3_000_000,
              months: 3,
              amount: 1_000_000,
              startDate: "2026-03-01",
              paidCount: 2,
            },
          },
        }),
      );
      const raceId = JSON.parse((await raceCreateRes.json()).result.content[0].text).installment
        .id as string;

      let arrivedAtRead = 0;
      let releaseReads!: () => void;
      const bothReadSameState = new Promise<void>((resolve) => {
        releaseReads = resolve;
      });
      const baseFindUnique = mockDb.item.findUnique.getMockImplementation()!;
      mockDb.item.findUnique.mockImplementation(
        async (args: Parameters<typeof baseFindUnique>[0]) => {
          const result = await baseFindUnique(args);
          if ((args as { where?: { id?: string } }).where?.id === raceId && arrivedAtRead < 2) {
            arrivedAtRead++;
            if (arrivedAtRead === 2) releaseReads();
            await bothReadSameState;
          }
          return result;
        },
      );

      const [raceRes1, raceRes2] = await Promise.all([
        POST(
          makeJsonRpcPost({
            id: 26,
            method: "tools/call",
            params: {
              name: "manageInstallment",
              arguments: { action: "pay", installmentId: raceId },
            },
          }),
        ),
        POST(
          makeJsonRpcPost({
            id: 27,
            method: "tools/call",
            params: {
              name: "manageInstallment",
              arguments: { action: "pay", installmentId: raceId },
            },
          }),
        ),
      ]);
      const raceBodies = await Promise.all([raceRes1.json(), raceRes2.json()]);
      const succeeded = raceBodies.filter((body) => body.result?.isError !== true);
      const failed = raceBodies.filter((body) => body.result?.isError === true);
      expect(succeeded).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(store.items.get(raceId)?.status).toBe("done");
      expect(store.items.get(raceId)?.dueDate).toBeNull();
      expect(JSON.parse(store.items.get(raceId)!.metadata!).paidCount).toBe(3);
      const raceTxs = store.transactions.filter((t) => t.note === "Concurrent Loan");
      expect(raceTxs).toHaveLength(1);
    });

    it("enforces Decimal(14,2) fractional precision across manageInstallment create, update, and stored pay", async () => {
      const store = installStatefulFinanceDb();

      const badCreateRes = await POST(
        makeJsonRpcPost({
          id: 28,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "create",
              title: "Three Decimal Create",
              total: 30,
              months: 3,
              amount: 10.125,
              currency: "USD",
              startDate: "2026-03-01",
            },
          },
        }),
      );
      const badCreateJson = await badCreateRes.json();
      expect(badCreateJson.result.isError).toBe(true);
      expect(store.items.size).toBe(0);

      const goodCreateRes = await POST(
        makeJsonRpcPost({
          id: 29,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "create",
              title: "Two Decimal Loan",
              total: 30.36,
              months: 3,
              amount: 10.12,
              currency: "USD",
              startDate: "2026-03-01",
            },
          },
        }),
      );
      const goodCreateJson = await goodCreateRes.json();
      expect(goodCreateJson.result.isError).not.toBe(true);
      const loanId = JSON.parse(goodCreateJson.result.content[0].text).installment.id as string;

      const badUpdateRes = await POST(
        makeJsonRpcPost({
          id: 30,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "update",
              installmentId: loanId,
              amount: 10.125,
            },
          },
        }),
      );
      const badUpdateJson = await badUpdateRes.json();
      expect(badUpdateJson.result.isError).toBe(true);
      expect(JSON.parse(store.items.get(loanId)!.metadata!).amount).toBe(10.12);

      await mockDb.item.create({
        data: {
          id: "mcp-legacy-3dec",
          type: "finance",
          title: "Stored 3-Decimal Loan",
          status: "active",
          startDate: new Date("2026-03-01T12:00:00.000Z"),
          dueDate: new Date("2026-03-01T12:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "installment",
            total: 30.375,
            months: 3,
            amount: 10.125,
            currency: "USD",
            paidCount: 0,
          }),
        },
      });

      const blockedPayRes = await POST(
        makeJsonRpcPost({
          id: 31,
          method: "tools/call",
          params: {
            name: "manageInstallment",
            arguments: {
              action: "pay",
              installmentId: "mcp-legacy-3dec",
            },
          },
        }),
      );
      const blockedPayJson = await blockedPayRes.json();
      expect(blockedPayJson.result.isError).toBe(true);
      expect(JSON.parse(store.items.get("mcp-legacy-3dec")!.metadata!).paidCount).toBe(0);
      expect(store.items.get("mcp-legacy-3dec")?.dueDate?.toISOString()).toBe(
        "2026-03-01T12:00:00.000Z",
      );
      expect(store.transactions).toHaveLength(0);
    });

    it("matches categories case-insensitively and enforces [start, nextMonthStart) in logFinanceTransaction, getTodayContext, and getFinanceSummary", async () => {
      const store = installStatefulFinanceDb();
      store.budgets.push({
        id: "bud-food-dec",
        month: "2026-12",
        category: "Food",
        limitAmount: 1_000_000,
        currency: "VND",
      });
      // Before start of 2026-12 in Asia/Ho_Chi_Minh (23:59:59.999 Nov 30 VN -> belongs to 2026-11)
      store.transactions.push({
        id: "tx-nov-boundary",
        kind: "expense",
        amount: 900_000,
        currency: "VND",
        category: "Food",
        note: "November supper",
        recurringRule: null,
        occurredAt: new Date("2026-11-30T16:59:59.999Z"),
        ...MOCK_TX_ROW_FIELDS,
      });
      // 00:30 on 1 Dec in Asia/Ho_Chi_Minh (belongs to 2026-12)
      store.transactions.push({
        id: "tx-early-dec",
        kind: "expense",
        amount: 200_000,
        currency: "VND",
        category: "FOOD",
        note: "Late night phở",
        recurringRule: null,
        occurredAt: new Date("2026-11-30T17:30:00.000Z"),
        ...MOCK_TX_ROW_FIELDS,
      });
      // Exact exclusive end of 2026-12 in Asia/Ho_Chi_Minh (00:00 Jan 1 VN -> belongs to 2027-01)
      store.transactions.push({
        id: "tx-jan-boundary",
        kind: "expense",
        amount: 500_000,
        currency: "VND",
        category: "Food",
        note: "New Year breakfast",
        recurringRule: null,
        occurredAt: new Date("2026-12-31T17:00:00.000Z"),
        ...MOCK_TX_ROW_FIELDS,
      });

      const logJson = await callMcpTool(201, "logFinanceTransaction", {
        kind: "expense",
        amount: 150_000,
        category: " food ",
        occurredAt: "2026-12-05T10:00:00.000Z",
      });
      expect(logJson.result.isError).not.toBe(true);
      const loggedPayload = JSON.parse(logJson.result.content[0].text);
      expect(loggedPayload.transaction.category).toBe("food");
      expect(loggedPayload.budgetSummary).toEqual({
        month: "2026-12",
        category: "Food",
        envelopeType: "category",
        limitAmount: 1_000_000,
        carryoverAmount: 0,
        available: 1_000_000,
        spentThisMonth: 350_000,
        remaining: 650_000,
        currency: "VND",
      });

      // Verify getTodayContext aggregates trimmed lowercase categories within [monthStart, monthEnd)
      mockDb.project.findMany.mockResolvedValue([]);
      mockDb.userMemory.findMany.mockResolvedValue([]);
      store.transactions.push({
        id: "tx-spaced-cat",
        kind: "expense",
        amount: 50_000,
        currency: "VND",
        category: " Food ",
        note: "Coffee",
        recurringRule: null,
        occurredAt: new Date("2026-12-06T03:00:00.000Z"),
        ...MOCK_TX_ROW_FIELDS,
      });

      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date("2026-12-06T04:00:00.000Z"));
        const todayJson = await callMcpTool(202, "getTodayContext", {});
        expect(todayJson.result.isError).not.toBe(true);
        const todayPayload = JSON.parse(todayJson.result.content[0].text);
        expect(todayPayload.financeSummary.totalExpense).toBe(400_000);
        expect(todayPayload.financeSummary.expenseByCategory).toEqual({ food: 400_000 });
        expect(todayPayload.financeSummary.budgets).toEqual([
          {
            category: "Food",
            envelopeType: "category",
            limitAmount: 1_000_000,
            carryoverAmount: 0,
            available: 1_000_000,
            spent: 400_000,
            remaining: 600_000,
            currency: "VND",
          },
        ]);
      } finally {
        vi.useRealTimers();
      }

      // Verify getFinanceSummary uses opts.timezone (VN includes 17:30Z on Nov 30; UTC excludes it)
      const vnSummaryJson = await callMcpTool(203, "getFinanceSummary", { month: "2026-12" });
      const vnSummary = JSON.parse(vnSummaryJson.result.content[0].text);
      expect(vnSummary.totals.expense).toBe(400_000);
      expect(vnSummary.transactions.map((t: { id: string }) => t.id)).toContain("tx-early-dec");
      expect(vnSummary.transactions.map((t: { id: string }) => t.id)).not.toContain(
        "tx-jan-boundary",
      );

      // In UTC, 2026-11-30T17:30Z is Nov 30 (excluded) and 2026-12-31T17:00Z is Dec 31 (included)
      mockDb.setting.findUnique.mockResolvedValueOnce({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "UTC" }),
      });
      const utcSummaryJson = await callMcpTool(204, "getFinanceSummary", { month: "2026-12" });
      const utcSummary = JSON.parse(utcSummaryJson.result.content[0].text);
      expect(utcSummary.totals.expense).toBe(700_000);
      expect(utcSummary.transactions.map((t: { id: string }) => t.id)).not.toContain(
        "tx-early-dec",
      );
      expect(utcSummary.transactions.map((t: { id: string }) => t.id)).toContain("tx-jan-boundary");
    });

    it("matches padded stored budgets/expenses literally without wildcard leakage in logFinanceTransaction", async () => {
      const store = installStatefulFinanceDb();
      store.budgets.push(
        {
          id: "bud-padded-food",
          month: "2026-12",
          category: "  Food  ",
          limitAmount: 1_000_000,
          currency: "VND",
        },
        {
          id: "bud-axb",
          month: "2026-12",
          category: "AXB",
          limitAmount: 900_000,
          currency: "VND",
        },
        {
          id: "bud-a-underscore-b",
          month: "2026-12",
          category: "  A_B  ",
          limitAmount: 500_000,
          currency: "VND",
        },
        {
          id: "bud-1000",
          month: "2026-12",
          category: "1000",
          limitAmount: 800_000,
          currency: "VND",
        },
        {
          id: "bud-100-pct",
          month: "2026-12",
          category: "100%",
          limitAmount: 400_000,
          currency: "VND",
        },
      );
      store.transactions.push(
        {
          id: "tx-padded-nov",
          kind: "expense",
          amount: 750_000,
          currency: "VND",
          category: " FOOD ",
          note: "November",
          recurringRule: null,
          occurredAt: new Date("2026-11-30T16:59:59.999Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-padded-dec",
          kind: "expense",
          amount: 200_000,
          currency: "VND",
          category: " FOOD ",
          note: "Lunch",
          recurringRule: null,
          occurredAt: new Date("2026-12-02T05:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-padded-jan",
          kind: "expense",
          amount: 600_000,
          currency: "VND",
          category: " FOOD ",
          note: "January",
          recurringRule: null,
          occurredAt: new Date("2026-12-31T17:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-axb",
          kind: "expense",
          amount: 300_000,
          currency: "VND",
          category: "AXB",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-03T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-a-underscore-b",
          kind: "expense",
          amount: 100_000,
          currency: "VND",
          category: " a_b ",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-04T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-1000",
          kind: "expense",
          amount: 250_000,
          currency: "VND",
          category: "1000",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-05T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-100-pct",
          kind: "expense",
          amount: 50_000,
          currency: "VND",
          category: " 100% ",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-06T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
      );

      const paddedRes = await callMcpTool(205, "logFinanceTransaction", {
        kind: "expense",
        amount: 150_000,
        category: " food ",
        occurredAt: "2026-12-07T10:00:00.000Z",
      });
      expect(paddedRes.result.isError).not.toBe(true);
      const paddedPayload = JSON.parse(paddedRes.result.content[0].text);
      expect(paddedPayload.budgetSummary).toEqual({
        month: "2026-12",
        category: "  Food  ",
        envelopeType: "category",
        limitAmount: 1_000_000,
        carryoverAmount: 0,
        available: 1_000_000,
        spentThisMonth: 350_000,
        remaining: 650_000,
        currency: "VND",
      });
      expect(store.budgets[0]?.category).toBe("  Food  ");
      expect(store.transactions.find((t) => t.id === "tx-padded-dec")?.category).toBe(" FOOD ");

      const underscoreRes = await callMcpTool(206, "logFinanceTransaction", {
        kind: "expense",
        amount: 25_000,
        category: "A_B",
        occurredAt: "2026-12-08T10:00:00.000Z",
      });
      expect(underscoreRes.result.isError).not.toBe(true);
      const underscorePayload = JSON.parse(underscoreRes.result.content[0].text);
      expect(underscorePayload.budgetSummary).toEqual({
        month: "2026-12",
        category: "  A_B  ",
        envelopeType: "category",
        limitAmount: 500_000,
        carryoverAmount: 0,
        available: 500_000,
        spentThisMonth: 125_000,
        remaining: 375_000,
        currency: "VND",
      });

      const percentRes = await callMcpTool(207, "logFinanceTransaction", {
        kind: "expense",
        amount: 30_000,
        category: "100%",
        occurredAt: "2026-12-09T10:00:00.000Z",
      });
      expect(percentRes.result.isError).not.toBe(true);
      const percentPayload = JSON.parse(percentRes.result.content[0].text);
      expect(percentPayload.budgetSummary).toEqual({
        month: "2026-12",
        category: "100%",
        envelopeType: "category",
        limitAmount: 400_000,
        carryoverAmount: 0,
        available: 400_000,
        spentThisMonth: 80_000,
        remaining: 320_000,
        currency: "VND",
      });
    });

    it("handles Object.prototype property names like Constructor and toString in getTodayContext", async () => {
      const store = installStatefulFinanceDb();
      mockDb.project.findMany.mockResolvedValue([]);
      mockDb.userMemory.findMany.mockResolvedValue([]);
      store.budgets.push(
        {
          id: "bud-ctor",
          month: "2026-12",
          category: "Constructor",
          limitAmount: 500_000,
          currency: "VND",
        },
        {
          id: "bud-tostr",
          month: "2026-12",
          category: "toString",
          limitAmount: 200_000,
          currency: "VND",
        },
      );
      store.transactions.push(
        {
          id: "tx-ctor-1",
          kind: "expense",
          amount: 120_000,
          currency: "VND",
          category: "Constructor",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-05T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
        {
          id: "tx-ctor-2",
          kind: "expense",
          amount: 30_000,
          currency: "VND",
          category: " constructor ",
          note: null,
          recurringRule: null,
          occurredAt: new Date("2026-12-06T10:00:00.000Z"),
          ...MOCK_TX_ROW_FIELDS,
        },
      );

      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date("2026-12-06T12:00:00.000Z"));
        const todayJson = await callMcpTool(208, "getTodayContext", {});
        expect(todayJson.result.isError).not.toBe(true);
        const todayPayload = JSON.parse(todayJson.result.content[0].text);
        expect(todayPayload.financeSummary.totalExpense).toBe(150_000);
        expect(todayPayload.financeSummary.expenseByCategory).toEqual({ constructor: 150_000 });
        expect(todayPayload.financeSummary.budgets).toEqual([
          {
            category: "Constructor",
            envelopeType: "category",
            limitAmount: 500_000,
            carryoverAmount: 0,
            available: 500_000,
            spent: 150_000,
            remaining: 350_000,
            currency: "VND",
          },
          {
            category: "toString",
            envelopeType: "category",
            limitAmount: 200_000,
            carryoverAmount: 0,
            available: 200_000,
            spent: 0,
            remaining: 200_000,
            currency: "VND",
          },
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Life domain tools with stateful persistence & boundary coverage", () => {
    interface StoredItem {
      id: string;
      type: string;
      title: string;
      content: string | null;
      domainId: string | null;
      projectId: string | null;
      status: string;
      commitment: string;
      hardDeadline: boolean;
      promisedTo: string | null;
      priority: number;
      energy: number;
      dueDate: Date | null;
      scheduledAt: Date | null;
      timeBlockStart: Date | null;
      timeBlockEnd: Date | null;
      completedAt: Date | null;
      durationMinutes: number | null;
      rescheduleCount: number;
      lastSlipReason: string | null;
      metadata: string | null;
      createdAt: Date;
      updatedAt: Date;
    }

    interface StoredHabitLog {
      id: string;
      itemId: string;
      date: Date;
      value: number;
      note: string | null;
      createdAt: Date;
    }

    function installStatefulLifeDb() {
      const items = new Map<string, StoredItem>();
      const habitLogs: StoredHabitLog[] = [];
      let itemSeq = 0;
      let logSeq = 0;

      const domains: Record<string, { id: string; key: string; name: string }> = {
        life: { id: "dom-life", key: "life", name: "Cuộc sống" },
        work: { id: "dom-work", key: "work", name: "Công việc" },
        growth: { id: "dom-growth", key: "growth", name: "Phát triển bản thân" },
        finance: { id: "dom-finance", key: "finance", name: "Tài chính" },
      };

      function resolveDomain(domainId: string | null) {
        if (!domainId) return null;
        return Object.values(domains).find((d) => d.id === domainId) ?? null;
      }

      function attachRelations(item: StoredItem, include?: Record<string, unknown>) {
        const result: Record<string, unknown> = { ...item };
        if (include?.domain) {
          const dom = resolveDomain(item.domainId);
          result.domain = dom ? { key: dom.key, name: dom.name } : null;
        }
        if (include?.project) {
          result.project = null;
        }
        const habitInclude = include?.habitLogs as
          | { where?: { date?: { gte?: Date } } }
          | undefined;
        if (habitInclude) {
          const gte = habitInclude.where?.date?.gte;
          result.habitLogs = habitLogs
            .filter((l) => l.itemId === item.id && (!gte || l.date >= gte))
            .sort((a, b) => b.date.getTime() - a.date.getTime());
        }
        return result;
      }

      function matchesDateFilter(value: Date | null, filter: unknown): boolean {
        if (filter === null) return value === null;
        if (!filter || typeof filter !== "object") return true;
        if (!value) return false;
        const range = filter as { gte?: Date; lte?: Date; lt?: Date };
        if (range.gte && value < range.gte) return false;
        if (range.lte && value > range.lte) return false;
        if (range.lt && value >= range.lt) return false;
        return true;
      }

      function matchesWhere(item: StoredItem, where?: Record<string, unknown>): boolean {
        if (!where) return true;
        if (typeof where.id === "string" && item.id !== where.id) return false;
        if (where.id && typeof where.id === "object") {
          const idObj = where.id as { in?: string[] };
          if (idObj.in && !idObj.in.includes(item.id)) return false;
        }
        if (typeof where.type === "string" && item.type !== where.type) return false;
        if (typeof where.domainId === "string" && item.domainId !== where.domainId) return false;
        if (typeof where.commitment === "string" && item.commitment !== where.commitment) {
          return false;
        }
        if (where.commitment && typeof where.commitment === "object") {
          const commitmentObj = where.commitment as { in?: string[] };
          if (commitmentObj.in && !commitmentObj.in.includes(item.commitment)) return false;
        }
        if (typeof where.status === "string" && item.status !== where.status) return false;
        if (where.status && typeof where.status === "object") {
          const statusObj = where.status as { not?: string; in?: string[] };
          if (statusObj.not && item.status === statusObj.not) return false;
          if (statusObj.in && !statusObj.in.includes(item.status)) return false;
        }
        if (where.title && typeof where.title === "object") {
          const t = where.title as { contains?: string };
          if (t.contains && !item.title.toLowerCase().includes(t.contains.toLowerCase())) {
            return false;
          }
        }
        if (where.content && typeof where.content === "object") {
          const c = where.content as { contains?: string };
          if (
            c.contains &&
            !(item.content ?? "").toLowerCase().includes(c.contains.toLowerCase())
          ) {
            return false;
          }
        }
        if ("dueDate" in where && !matchesDateFilter(item.dueDate, where.dueDate)) {
          return false;
        }
        if ("scheduledAt" in where && !matchesDateFilter(item.scheduledAt, where.scheduledAt)) {
          return false;
        }
        if (
          "timeBlockStart" in where &&
          !matchesDateFilter(item.timeBlockStart, where.timeBlockStart)
        ) {
          return false;
        }
        if ("createdAt" in where && !matchesDateFilter(item.createdAt, where.createdAt)) {
          return false;
        }
        if (where.priority && typeof where.priority === "object") {
          const priorityFilter = where.priority as { gte?: number };
          if (priorityFilter.gte !== undefined && item.priority < priorityFilter.gte) {
            return false;
          }
        }
        if (where.recurrenceRule && typeof where.recurrenceRule === "object") {
          const ruleFilter = where.recurrenceRule as { not?: string | null };
          const itemRule = (item as { recurrenceRule?: string | null }).recurrenceRule ?? null;
          if (ruleFilter.not === null && itemRule === null) {
            return false;
          }
        }
        if (Array.isArray(where.OR)) {
          if (!where.OR.some((sub) => matchesWhere(item, sub as Record<string, unknown>))) {
            return false;
          }
        }
        if (Array.isArray(where.AND)) {
          if (!where.AND.every((sub) => matchesWhere(item, sub as Record<string, unknown>))) {
            return false;
          }
        }
        return true;
      }

      mockDb.domain.findUnique.mockImplementation(
        async ({ where }: { where: { key?: string } }) => {
          const dom = where.key ? domains[where.key] : undefined;
          return dom ? { id: dom.id } : null;
        },
      );

      mockDb.item.create.mockImplementation(
        async ({
          data,
          include,
        }: {
          data: Partial<StoredItem>;
          include?: Record<string, unknown>;
        }) => {
          const now = new Date();
          const created: StoredItem = {
            id: data.id ?? `item-${++itemSeq}`,
            type: data.type ?? "task",
            title: data.title ?? "",
            content: data.content ?? null,
            domainId: data.domainId ?? null,
            projectId: data.projectId ?? null,
            status: data.status ?? "active",
            commitment: data.commitment ?? "commit",
            hardDeadline: data.hardDeadline ?? false,
            promisedTo: data.promisedTo ?? null,
            priority: data.priority ?? 0,
            energy: data.energy ?? 0,
            dueDate: (data.dueDate as Date | null | undefined) ?? null,
            scheduledAt: (data.scheduledAt as Date | null | undefined) ?? null,
            timeBlockStart: (data.timeBlockStart as Date | null | undefined) ?? null,
            timeBlockEnd: (data.timeBlockEnd as Date | null | undefined) ?? null,
            completedAt: (data.completedAt as Date | null | undefined) ?? null,
            durationMinutes: data.durationMinutes ?? null,
            rescheduleCount: 0,
            lastSlipReason: null,
            metadata: data.metadata ?? null,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          items.set(created.id, created);
          return attachRelations(created, include);
        },
      );

      mockDb.item.findUnique.mockImplementation(
        async ({
          where,
          include,
        }: {
          where: { id: string };
          include?: Record<string, unknown>;
        }) => {
          const found = items.get(where.id);
          return found ? attachRelations(found, include) : null;
        },
      );

      mockDb.item.findMany.mockImplementation(
        async (args: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          orderBy?: Record<string, "asc" | "desc">;
          take?: number;
        }) => {
          let rows = Array.from(items.values()).filter((item) => matchesWhere(item, args?.where));
          if (args?.orderBy?.updatedAt) {
            const dir = args.orderBy.updatedAt === "asc" ? 1 : -1;
            rows = rows.sort((a, b) => (a.updatedAt.getTime() - b.updatedAt.getTime()) * dir);
          } else if (args?.orderBy?.createdAt) {
            const dir = args.orderBy.createdAt === "asc" ? 1 : -1;
            rows = rows.sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) * dir);
          }
          if (typeof args?.take === "number") {
            rows = rows.slice(0, args.take);
          }
          return rows.map((row) => attachRelations(row, args?.include));
        },
      );

      mockDb.item.update.mockImplementation(
        async ({
          where,
          data,
          include,
        }: {
          where: { id: string };
          data: Partial<StoredItem>;
          include?: Record<string, unknown>;
        }) => {
          const existing = items.get(where.id);
          if (!existing) throw new Error(`Item ${where.id} not found in mock store`);
          const updated: StoredItem = {
            ...existing,
            ...data,
            updatedAt: new Date(),
          };
          items.set(updated.id, updated);
          return attachRelations(updated, include);
        },
      );

      mockDb.habitLog.findFirst.mockImplementation(
        async ({ where }: { where: { itemId: string; date?: { gte?: Date; lt?: Date } } }) => {
          return (
            habitLogs.find(
              (l) => l.itemId === where.itemId && matchesDateFilter(l.date, where.date),
            ) ?? null
          );
        },
      );

      mockDb.habitLog.create.mockImplementation(
        async ({
          data,
        }: {
          data: { itemId: string; date: Date; value?: number; note?: string | null };
        }) => {
          const created: StoredHabitLog = {
            id: `hlog-${++logSeq}`,
            itemId: data.itemId,
            date: data.date,
            value: data.value ?? 1,
            note: data.note ?? null,
            createdAt: new Date(),
          };
          habitLogs.push(created);
          return created;
        },
      );

      mockDb.habitLog.delete.mockImplementation(async ({ where }: { where: { id: string } }) => {
        const idx = habitLogs.findIndex((l) => l.id === where.id);
        if (idx === -1) throw new Error(`HabitLog ${where.id} not found`);
        const [removed] = habitLogs.splice(idx, 1);
        return removed;
      });

      mockDb.habitLog.deleteMany.mockImplementation(
        async ({ where }: { where: { itemId: string; date?: { gte?: Date; lt?: Date } } }) => {
          let count = 0;
          for (let i = habitLogs.length - 1; i >= 0; i--) {
            const log = habitLogs[i]!;
            if (log.itemId === where.itemId && matchesDateFilter(log.date, where.date)) {
              habitLogs.splice(i, 1);
              count++;
            }
          }
          return { count };
        },
      );

      mockDb.habitLog.findMany.mockImplementation(
        async ({ where }: { where: { itemId: string; date?: { gte?: Date } } }) => {
          return habitLogs.filter(
            (l) => l.itemId === where.itemId && matchesDateFilter(l.date, where.date),
          );
        },
      );

      return { items, habitLogs, domains };
    }

    let store: ReturnType<typeof installStatefulLifeDb>;

    beforeEach(() => {
      store = installStatefulLifeDb();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("persists manageHabit CRUD + toggleHabit value and reads them back from store", async () => {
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
      expect(createRes.status).toBe(200);
      const createBody = JSON.parse((await createRes.json()).result.content[0].text);
      const habitId = createBody.habit.id as string;
      expect(store.items.get(habitId)).toMatchObject({
        type: "habit",
        title: "Uống nước",
        status: "active",
      });

      const toggleRes = await POST(
        makeJsonRpcPost({
          id: 16,
          method: "tools/call",
          params: {
            name: "toggleHabit",
            arguments: {
              itemId: habitId,
              value: 500,
              note: "Buổi sáng",
            },
          },
        }),
      );
      expect(toggleRes.status).toBe(200);
      const toggleBody = JSON.parse((await toggleRes.json()).result.content[0].text);
      expect(toggleBody).toMatchObject({
        itemId: habitId,
        logged: true,
        value: 500,
        consistency7d: 14,
      });
      expect(store.habitLogs).toHaveLength(1);
      expect(store.habitLogs[0]).toMatchObject({ itemId: habitId, value: 500, note: "Buổi sáng" });

      const listRes = await POST(
        makeJsonRpcPost({
          id: 17,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      expect(listRes.status).toBe(200);
      expect(JSON.parse((await listRes.json()).result.content[0].text)).toMatchObject({
        action: "list",
        count: 1,
        habits: [
          expect.objectContaining({
            id: habitId,
            doneToday: true,
            consistency7d: 14,
            recentLogs: [expect.objectContaining({ value: 500, note: "Buổi sáng" })],
          }),
        ],
      });

      const updateRes = await POST(
        makeJsonRpcPost({
          id: 18,
          method: "tools/call",
          params: {
            name: "manageHabit",
            arguments: {
              action: "update",
              habitId,
              newTitle: "Uống nước lọc",
              cadence: "weekdays",
              target: 2500,
            },
          },
        }),
      );
      expect(updateRes.status).toBe(200);
      expect(store.items.get(habitId)?.title).toBe("Uống nước lọc");
      expect(JSON.parse(store.items.get(habitId)!.metadata!)).toMatchObject({
        cadence: "weekdays",
        target: 2500,
        unit: "ml",
      });

      const archiveRes = await POST(
        makeJsonRpcPost({
          id: 19,
          method: "tools/call",
          params: {
            name: "manageHabit",
            arguments: { action: "archive", habitId },
          },
        }),
      );
      expect(archiveRes.status).toBe(200);
      expect(mockDb.item.update).toHaveBeenLastCalledWith({
        where: { id: habitId },
        data: { status: "archived" },
      });
      expect(store.items.get(habitId)?.status).toBe("archived");

      const afterArchiveList = await POST(
        makeJsonRpcPost({
          id: 20,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      expect(JSON.parse((await afterArchiveList.json()).result.content[0].text)).toMatchObject({
        count: 0,
        habits: [],
      });
    });

    it("handles toggleHabit + manageHabit.list consistently in America/Los_Angeles and Asia/Ho_Chi_Minh before UTC midnight", async () => {
      vi.useFakeTimers();

      // 1) Negative UTC offset: America/Los_Angeles (UTC-7 in July)
      // 2026-07-01T16:00:00Z is July 1 09:00 in LA (and July 1 in UTC).
      // Previously, formatDateKeyInTimezone(storedJuly1Utc00, "America/Los_Angeles") shifted back to 2026-06-30 -> doneToday: false!
      mockDb.setting.findUnique.mockResolvedValue({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "America/Los_Angeles" }),
      });
      vi.setSystemTime(new Date("2026-07-01T16:00:00.000Z"));

      const laCreate = await POST(
        makeJsonRpcPost({
          id: 201,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "create", title: "Meditate LA" } },
        }),
      );
      const laHabitId = JSON.parse((await laCreate.json()).result.content[0].text).habit.id;

      const laToggle = await POST(
        makeJsonRpcPost({
          id: 202,
          method: "tools/call",
          params: { name: "toggleHabit", arguments: { itemId: laHabitId } },
        }),
      );
      expect(JSON.parse((await laToggle.json()).result.content[0].text)).toMatchObject({
        date: "2026-07-01",
        logged: true,
        consistency7d: 14,
      });

      const laList = await POST(
        makeJsonRpcPost({
          id: 203,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      expect(JSON.parse((await laList.json()).result.content[0].text)).toMatchObject({
        habits: [expect.objectContaining({ id: laHabitId, doneToday: true, consistency7d: 14 })],
      });

      // 2) Positive UTC offset before UTC midnight: Asia/Ho_Chi_Minh (UTC+7)
      // 2026-06-30T18:00:00Z is July 1 01:00 in Ho Chi Minh City, while UTC is still June 30.
      mockDb.setting.findUnique.mockResolvedValue({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "Asia/Ho_Chi_Minh" }),
      });
      vi.setSystemTime(new Date("2026-06-30T18:00:00.000Z"));

      const vnCreate = await POST(
        makeJsonRpcPost({
          id: 204,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "create", title: "Stretch VN" } },
        }),
      );
      const vnHabitId = JSON.parse((await vnCreate.json()).result.content[0].text).habit.id;

      const vnToggle = await POST(
        makeJsonRpcPost({
          id: 205,
          method: "tools/call",
          params: { name: "toggleHabit", arguments: { itemId: vnHabitId } },
        }),
      );
      expect(JSON.parse((await vnToggle.json()).result.content[0].text)).toMatchObject({
        date: "2026-07-01",
        logged: true,
        consistency7d: 14,
      });

      const vnList = await POST(
        makeJsonRpcPost({
          id: 206,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      expect(JSON.parse((await vnList.json()).result.content[0].text)).toMatchObject({
        habits: expect.arrayContaining([
          expect.objectContaining({ id: vnHabitId, doneToday: true, consistency7d: 14 }),
        ]),
      });
    });

    it("getTodayContext returns energy and content on task lists and aligns habit doneToday and consistency7d with manageHabit and runScheduler", async () => {
      vi.useFakeTimers();
      mockDb.project.findMany.mockResolvedValue([]);
      mockDb.financeTransaction.findMany.mockResolvedValue([]);
      mockDb.financeBudget.findMany.mockResolvedValue([]);
      mockDb.userMemory.findMany.mockResolvedValue([]);

      // 1) America/Los_Angeles (UTC-7 in July): 2026-07-01T16:00:00Z is July 1 09:00 LA
      mockDb.setting.findUnique.mockResolvedValue({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "America/Los_Angeles" }),
      });
      const laNow = new Date("2026-07-01T16:00:00.000Z");
      vi.setSystemTime(laNow);

      await mockDb.item.create({
        data: {
          id: "task-active-1",
          type: "task",
          title: "Deep review",
          content: "Line 1\nLine 2 full markdown body",
          domainId: "dom-work",
          status: "active",
          priority: 2,
          energy: 3,
          dueDate: new Date("2026-07-01T20:00:00.000Z"),
        },
      });
      await mockDb.item.create({
        data: {
          id: "task-block-1",
          type: "task",
          title: "Inbox triage block",
          content: null,
          domainId: "dom-life",
          status: "active",
          priority: 1,
          energy: 1,
          timeBlockStart: new Date("2026-07-01T17:00:00.000Z"),
          timeBlockEnd: new Date("2026-07-01T17:30:00.000Z"),
          durationMinutes: 30,
        },
      });
      await mockDb.item.create({
        data: {
          id: "task-overdue-1",
          type: "task",
          title: "Overdue tax check",
          content: "Check receipts folder",
          domainId: "dom-finance",
          status: "active",
          priority: 2,
          energy: 2,
          dueDate: new Date("2026-06-30T12:00:00.000Z"),
        },
      });
      await mockDb.item.create({
        data: {
          id: "hab-la-ctx",
          type: "habit",
          title: "Morning walk",
          domainId: "dom-life",
          status: "active",
          metadata: JSON.stringify({ target: 2 }),
        },
      });
      await mockDb.habitLog.create({
        data: {
          itemId: "hab-la-ctx",
          date: new Date("2026-07-01T00:00:00.000Z"),
          value: 1,
        },
      });

      const laCtxRes = await POST(
        makeJsonRpcPost({
          id: 207,
          method: "tools/call",
          params: { name: "getTodayContext", arguments: {} },
        }),
      );
      const laCtx = JSON.parse((await laCtxRes.json()).result.content[0].text) as {
        today: string;
        timezone: string;
        month: string;
        activeTasks: Array<Record<string, unknown>>;
        todayTimeBlocks: Array<Record<string, unknown>>;
        overdueTasks: Array<Record<string, unknown>>;
        habits: Array<Record<string, unknown>>;
        activeProjects: unknown[];
        financeSummary: Record<string, unknown>;
        memories: unknown[];
      };

      expect(laCtx.today).toBe("2026-07-01");
      expect(laCtx.timezone).toBe("America/Los_Angeles");
      expect(laCtx.month).toBe("2026-07");
      expect(laCtx.activeProjects).toEqual([]);
      expect(laCtx.memories).toEqual([]);
      expect(laCtx.financeSummary).toMatchObject({ month: "2026-07", currency: "VND" });

      expect(laCtx.activeTasks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "task-active-1",
            title: "Deep review",
            energy: 3,
            content: "Line 1\nLine 2 full markdown body",
            domain: "work",
            priority: 2,
          }),
          expect.objectContaining({
            id: "task-block-1",
            title: "Inbox triage block",
            energy: 1,
            content: null,
          }),
        ]),
      );
      expect(laCtx.todayTimeBlocks).toEqual([
        expect.objectContaining({
          id: "task-block-1",
          title: "Inbox triage block",
          energy: 1,
          content: null,
          durationMinutes: 30,
        }),
      ]);
      expect(laCtx.overdueTasks).toEqual([
        expect.objectContaining({
          id: "task-overdue-1",
          title: "Overdue tax check",
          energy: 2,
          content: "Check receipts folder",
          domain: "finance",
        }),
      ]);
      expect(laCtx.habits).toEqual([
        {
          id: "hab-la-ctx",
          title: "Morning walk",
          doneToday: true,
          consistency7d: 14,
          minLabel: null,
        },
      ]);

      // 2) Cross-surface agreement in Asia/Ho_Chi_Minh before UTC midnight
      mockDb.setting.findUnique.mockResolvedValue({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "Asia/Ho_Chi_Minh" }),
      });
      const vnNow = new Date("2026-06-30T18:00:00.000Z");
      vi.setSystemTime(vnNow);

      const vnCtxRes = await POST(
        makeJsonRpcPost({
          id: 208,
          method: "tools/call",
          params: { name: "getTodayContext", arguments: {} },
        }),
      );
      const vnCtx = JSON.parse((await vnCtxRes.json()).result.content[0].text) as {
        today: string;
        habits: Array<{ id: string; doneToday: boolean; consistency7d: number }>;
      };
      expect(vnCtx.today).toBe("2026-07-01");
      expect(vnCtx.habits).toEqual([
        expect.objectContaining({ id: "hab-la-ctx", doneToday: true, consistency7d: 14 }),
      ]);

      const vnListRes = await POST(
        makeJsonRpcPost({
          id: 209,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      const vnList = JSON.parse((await vnListRes.json()).result.content[0].text) as {
        habits: Array<{ id: string; doneToday: boolean; consistency7d: number }>;
      };
      expect(vnList.habits).toEqual([
        expect.objectContaining({ id: "hab-la-ctx", doneToday: true, consistency7d: 14 }),
      ]);

      await runScheduler(mockDb as never, vnNow, "Asia/Ho_Chi_Minh");
      const updatedHabit = store.items.get("hab-la-ctx");
      expect(JSON.parse(String(updatedHabit?.metadata))).toEqual({
        target: 2,
        consistency7d: 14,
      });
    });

    it("persists manageJournal CRUD and rejects ambiguous title-only writes without mutating", async () => {
      const createRes = await POST(
        makeJsonRpcPost({
          id: 21,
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
      const journalId = JSON.parse((await createRes.json()).result.content[0].text).entry.id;
      expect(store.items.get(journalId)).toMatchObject({
        type: "journal",
        title: "Buổi sáng bình yên",
        content: "Ngủ dậy sớm và uống cà phê.",
      });

      const getRes = await POST(
        makeJsonRpcPost({
          id: 22,
          method: "tools/call",
          params: { name: "manageJournal", arguments: { action: "get", journalId } },
        }),
      );
      expect(JSON.parse((await getRes.json()).result.content[0].text)).toMatchObject({
        action: "get",
        entry: { id: journalId, content: "Ngủ dậy sớm và uống cà phê.", mood: 4 },
      });

      const updateRes = await POST(
        makeJsonRpcPost({
          id: 23,
          method: "tools/call",
          params: {
            name: "manageJournal",
            arguments: {
              action: "update",
              journalId,
              appendContent: "Buổi chiều hoàn thành xong báo cáo.",
              mood: 5,
            },
          },
        }),
      );
      expect(updateRes.status).toBe(200);
      expect(store.items.get(journalId)?.content).toBe(
        "Ngủ dậy sớm và uống cà phê.\n\nBuổi chiều hoàn thành xong báo cáo.",
      );
      expect(JSON.parse(store.items.get(journalId)!.metadata!)).toMatchObject({ mood: 5 });

      // Ambiguous title check: two active journals with the same normalized title
      await mockDb.item.create({
        data: {
          id: "journal-dup-1",
          type: "journal",
          title: "Daily Reflection",
          content: "First entry",
          status: "active",
        },
      });
      await mockDb.item.create({
        data: {
          id: "journal-dup-2",
          type: "journal",
          title: " daily reflection ",
          content: "Second entry",
          status: "active",
        },
      });

      const ambigUpdate = await POST(
        makeJsonRpcPost({
          id: 24,
          method: "tools/call",
          params: {
            name: "manageJournal",
            arguments: {
              action: "update",
              title: "Daily Reflection",
              appendContent: "Should not append",
            },
          },
        }),
      );
      const ambigUpdateJson = await ambigUpdate.json();
      expect(ambigUpdateJson.result.isError).toBe(true);
      expect(ambigUpdateJson.result.content[0].text).toContain("Multiple journal items match");
      expect(store.items.get("journal-dup-1")?.content).toBe("First entry");
      expect(store.items.get("journal-dup-2")?.content).toBe("Second entry");

      const ambigArchive = await POST(
        makeJsonRpcPost({
          id: 25,
          method: "tools/call",
          params: {
            name: "manageJournal",
            arguments: { action: "archive", title: "Daily Reflection" },
          },
        }),
      );
      expect((await ambigArchive.json()).result.isError).toBe(true);
      expect(store.items.get("journal-dup-1")?.status).toBe("active");
      expect(store.items.get("journal-dup-2")?.status).toBe("active");

      const archiveRes = await POST(
        makeJsonRpcPost({
          id: 26,
          method: "tools/call",
          params: { name: "manageJournal", arguments: { action: "archive", journalId } },
        }),
      );
      expect(archiveRes.status).toBe(200);
      expect(mockDb.item.update).toHaveBeenLastCalledWith({
        where: { id: journalId },
        data: { status: "archived" },
      });
      expect(store.items.get(journalId)?.status).toBe("archived");
    });

    it("finds matches beyond former 50-row prefilter cap in manageJournal, manageSymptom, and manageContact", async () => {
      // 1) Journal: 55 newer entries outside date range + 1 older entry inside range
      await mockDb.item.create({
        data: {
          id: "j-target",
          type: "journal",
          title: "Kỷ niệm tháng 10",
          content: "Chuyến đi Đà Lạt",
          domainId: "dom-life",
          status: "active",
          scheduledAt: new Date("2026-10-15T08:00:00.000Z"),
          createdAt: new Date("2026-10-15T08:00:00.000Z"),
        },
      });
      for (let i = 0; i < 55; i++) {
        await mockDb.item.create({
          data: {
            id: `j-new-${i}`,
            type: "journal",
            title: `Nhật ký tháng 12 #${i}`,
            content: "Nội dung mới",
            domainId: "dom-life",
            status: "active",
            scheduledAt: new Date(Date.UTC(2026, 11, 1 + (i % 10), i % 24)),
            createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 10), i % 24)),
          },
        });
      }

      const journalList = await POST(
        makeJsonRpcPost({
          id: 301,
          method: "tools/call",
          params: {
            name: "manageJournal",
            arguments: {
              action: "list",
              dateFrom: "2026-10-01T00:00:00.000Z",
              dateTo: "2026-10-31T23:59:59.000Z",
              limit: 1,
            },
          },
        }),
      );
      expect(JSON.parse((await journalList.json()).result.content[0].text)).toMatchObject({
        action: "list",
        count: 1,
        entries: [expect.objectContaining({ id: "j-target", title: "Kỷ niệm tháng 10" })],
      });

      // 2) Symptom: 55 newer mild symptoms + 1 older severe symptom
      await mockDb.item.create({
        data: {
          id: "s-severe",
          type: "symptom",
          title: "Sốt cao",
          domainId: "dom-life",
          status: "active",
          scheduledAt: new Date("2026-11-20T08:00:00.000Z"),
          createdAt: new Date("2026-11-20T08:00:00.000Z"),
          metadata: JSON.stringify({ severity: 5 }),
        },
      });
      for (let i = 0; i < 55; i++) {
        await mockDb.item.create({
          data: {
            id: `s-mild-${i}`,
            type: "symptom",
            title: `Mỏi nhẹ #${i}`,
            domainId: "dom-life",
            status: "active",
            scheduledAt: new Date(Date.UTC(2026, 11, 1 + (i % 10), i % 24)),
            createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 10), i % 24)),
            metadata: JSON.stringify({ severity: 2 }),
          },
        });
      }

      const symptomList = await POST(
        makeJsonRpcPost({
          id: 302,
          method: "tools/call",
          params: {
            name: "manageSymptom",
            arguments: { action: "list", minSeverity: 5, limit: 1 },
          },
        }),
      );
      expect(JSON.parse((await symptomList.json()).result.content[0].text)).toMatchObject({
        action: "list",
        count: 1,
        symptoms: [expect.objectContaining({ id: "s-severe", severity: 5 })],
      });

      // 3) Contact: 55 newer up-to-date contacts + 2 older overdue contacts
      const recentContact = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
      await mockDb.item.create({
        data: {
          id: "c-due-oldest",
          type: "contact",
          title: "Anh Tuấn",
          domainId: "dom-life",
          status: "active",
          metadata: JSON.stringify({ relationship: "mentor", lastContact: "2026-01-01" }),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      await mockDb.item.create({
        data: {
          id: "c-due-second",
          type: "contact",
          title: "Chị Hoa",
          domainId: "dom-life",
          status: "active",
          metadata: JSON.stringify({ relationship: "close friend", lastContact: "2026-10-01" }),
          updatedAt: new Date("2026-10-01T00:00:00.000Z"),
        },
      });
      for (let i = 0; i < 55; i++) {
        await mockDb.item.create({
          data: {
            id: `c-fresh-${i}`,
            type: "contact",
            title: `Đồng nghiệp #${i}`,
            domainId: "dom-life",
            status: "active",
            metadata: JSON.stringify({ relationship: "colleague", lastContact: recentContact }),
            updatedAt: new Date(Date.UTC(2026, 11, 10, i % 24)),
          },
        });
      }

      const contactList = await POST(
        makeJsonRpcPost({
          id: 303,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: { action: "list", onlyDue: true, limit: 1 },
          },
        }),
      );
      expect(JSON.parse((await contactList.json()).result.content[0].text)).toMatchObject({
        action: "list",
        count: 1,
        dueCount: 2,
        contacts: [expect.objectContaining({ id: "c-due-oldest", overdue: true })],
      });
    });

    it("validates contact dates, preserves newer lastContact on backdated log_contact, and supports archive", async () => {
      const badCreate = await POST(
        makeJsonRpcPost({
          id: 401,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "create",
              name: "Minh Anh",
              relationship: "close friend",
              lastContact: "not a date",
            },
          },
        }),
      );
      expect((await badCreate.json()).result.isError).toBe(true);
      expect(store.items.size).toBe(0);

      const badOverflowBirthday = await POST(
        makeJsonRpcPost({
          id: 402,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "create",
              name: "Minh Anh",
              birthday: "2026-02-31",
            },
          },
        }),
      );
      expect((await badOverflowBirthday.json()).result.isError).toBe(true);
      expect(store.items.size).toBe(0);

      const createRes = await POST(
        makeJsonRpcPost({
          id: 403,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "create",
              name: "Minh Anh",
              relationship: "close friend",
              birthday: "1996-05-12",
              lastContact: "2026-12-08",
              content: "Bạn đại học",
            },
          },
        }),
      );
      const contactId = JSON.parse((await createRes.json()).result.content[0].text).contact.id;

      // Reject malformed contactedAt without modifying metadata or notes
      const badLog = await POST(
        makeJsonRpcPost({
          id: 404,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "log_contact",
              contactId,
              contactedAt: "not a date",
              note: "Should never be saved",
            },
          },
        }),
      );
      expect((await badLog.json()).result.isError).toBe(true);
      expect(store.items.get(contactId)?.content).toBe("Bạn đại học");
      expect(JSON.parse(store.items.get(contactId)!.metadata!)).toMatchObject({
        lastContact: "2026-12-08",
      });

      // Backdated log_contact appends note with backdated label but preserves newer lastContact (2026-12-08)
      const backdatedLog = await POST(
        makeJsonRpcPost({
          id: 405,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "log_contact",
              contactId,
              contactedAt: "2026-11-15",
              note: "Gặp mặt ở hội thảo",
            },
          },
        }),
      );
      const backdatedBody = JSON.parse((await backdatedLog.json()).result.content[0].text);
      expect(backdatedBody).toMatchObject({
        action: "log_contact",
        contact: {
          id: contactId,
          lastContact: "2026-12-08",
          overdue: false,
        },
      });
      expect(store.items.get(contactId)?.content).toBe(
        "Bạn đại học\n[2026-11-15] Gặp mặt ở hội thảo",
      );

      // Explicit update with malformed lastContact rejects and leaves store unchanged
      const badUpdate = await POST(
        makeJsonRpcPost({
          id: 406,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "update",
              contactId,
              lastContact: "bad-date",
            },
          },
        }),
      );
      expect((await badUpdate.json()).result.isError).toBe(true);
      expect(JSON.parse(store.items.get(contactId)!.metadata!).lastContact).toBe("2026-12-08");

      // Explicit date correction on update DOES allow setting an earlier valid lastContact
      const explicitUpdate = await POST(
        makeJsonRpcPost({
          id: 407,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: {
              action: "update",
              contactId,
              lastContact: "2026-10-01",
            },
          },
        }),
      );
      expect(JSON.parse((await explicitUpdate.json()).result.content[0].text)).toMatchObject({
        action: "update",
        contact: { id: contactId, lastContact: "2026-10-01", overdue: true },
      });

      const archiveRes = await POST(
        makeJsonRpcPost({
          id: 408,
          method: "tools/call",
          params: {
            name: "manageContact",
            arguments: { action: "archive", contactId },
          },
        }),
      );
      expect(archiveRes.status).toBe(200);
      expect(mockDb.item.update).toHaveBeenLastCalledWith({
        where: { id: contactId },
        data: { status: "archived" },
      });
      expect(store.items.get(contactId)?.status).toBe("archived");
    });

    it("resolves manageTask by title past 100 newer rows, preserves completedAt on repeated done update, and clears on reopen", async () => {
      await mockDb.item.create({
        data: {
          id: "task-older-unique",
          type: "task",
          title: "Khám sức khỏe tổng quát",
          content: "Mang theo hồ sơ cũ",
          domainId: "dom-life",
          status: "active",
          priority: 3,
          energy: 2,
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      for (let i = 0; i < 105; i++) {
        await mockDb.item.create({
          data: {
            id: `task-newer-${i}`,
            type: "task",
            title: `Newer task #${i}`,
            domainId: "dom-life",
            status: "active",
            updatedAt: new Date(Date.UTC(2026, 11, 1 + (i % 10), i % 24)),
          },
        });
      }

      const getByTitle = await POST(
        makeJsonRpcPost({
          id: 501,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "get", title: "khám sức khỏe tổng quát" },
          },
        }),
      );
      expect(JSON.parse((await getByTitle.json()).result.content[0].text)).toMatchObject({
        action: "get",
        task: { id: "task-older-unique", content: "Mang theo hồ sơ cũ", energy: 2 },
      });

      // Seed an original completedAt last month and verify repeated done update preserves it
      const originalCompletedAt = new Date("2026-11-10T09:30:00.000Z");
      await mockDb.item.update({
        where: { id: "task-older-unique" },
        data: { status: "done", completedAt: originalCompletedAt },
      });

      const repeatDoneUpdate = await POST(
        makeJsonRpcPost({
          id: 502,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              title: "Khám sức khỏe tổng quát",
              newTitle: "Khám sức khỏe định kỳ",
              status: "done",
            },
          },
        }),
      );
      expect(JSON.parse((await repeatDoneUpdate.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: {
          id: "task-older-unique",
          title: "Khám sức khỏe định kỳ",
          status: "done",
          completedAt: originalCompletedAt.toISOString(),
        },
      });
      expect(store.items.get("task-older-unique")?.completedAt?.toISOString()).toBe(
        originalCompletedAt.toISOString(),
      );

      const reopenRes = await POST(
        makeJsonRpcPost({
          id: 503,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "reopen", taskId: "task-older-unique" },
          },
        }),
      );
      expect(JSON.parse((await reopenRes.json()).result.content[0].text)).toMatchObject({
        action: "reopen",
        task: { id: "task-older-unique", status: "active", completedAt: null },
      });
      expect(store.items.get("task-older-unique")?.completedAt).toBeNull();

      // Transitioning from active -> done sets a new completedAt
      const completeAgain = await POST(
        makeJsonRpcPost({
          id: 504,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "update", taskId: "task-older-unique", status: "done" },
          },
        }),
      );
      expect(JSON.parse((await completeAgain.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: { id: "task-older-unique", status: "done" },
      });
      expect(store.items.get("task-older-unique")?.completedAt).toBeInstanceOf(Date);

      const archiveRes = await POST(
        makeJsonRpcPost({
          id: 505,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "archive", taskId: "task-older-unique" },
          },
        }),
      );
      expect(archiveRes.status).toBe(200);
      expect(mockDb.item.update).toHaveBeenLastCalledWith({
        where: { id: "task-older-unique" },
        data: { status: "archived" },
      });
      expect(store.items.get("task-older-unique")?.status).toBe("archived");
    });

    it("persists manageSymptom log, update, and archive in store", async () => {
      const logRes = await POST(
        makeJsonRpcPost({
          id: 601,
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
      const symptomId = JSON.parse((await logRes.json()).result.content[0].text).symptom.id;
      expect(store.items.get(symptomId)).toMatchObject({
        type: "symptom",
        title: "Đau nửa đầu",
        status: "active",
      });

      const updateRes = await POST(
        makeJsonRpcPost({
          id: 602,
          method: "tools/call",
          params: {
            name: "manageSymptom",
            arguments: { action: "update", symptomId, severity: 2, status: "done" },
          },
        }),
      );
      expect(JSON.parse((await updateRes.json()).result.content[0].text)).toMatchObject({
        action: "update",
        symptom: { id: symptomId, severity: 2, status: "done" },
      });
      expect(JSON.parse(store.items.get(symptomId)!.metadata!)).toMatchObject({ severity: 2 });

      const archiveRes = await POST(
        makeJsonRpcPost({
          id: 603,
          method: "tools/call",
          params: {
            name: "manageSymptom",
            arguments: { action: "archive", symptomId },
          },
        }),
      );
      expect(archiveRes.status).toBe(200);
      const archiveJson = await archiveRes.json();
      expect(archiveJson.result?.isError).not.toBe(true);
      expect(JSON.parse(archiveJson.result.content[0].text)).toMatchObject({
        action: "archive",
        archived: true,
        symptomId,
      });
      expect(mockDb.item.update).toHaveBeenLastCalledWith({
        where: { id: symptomId },
        data: { status: "archived" },
      });
      expect(store.items.get(symptomId)?.status).toBe("archived");
    });

    it("rejects unknown metadata keys and archive with wrong-type metadata through MCP dispatch without writing", async () => {
      const unknownKeyRes = await POST(
        makeJsonRpcPost({
          id: 701,
          method: "tools/call",
          params: {
            name: "manageItem",
            arguments: {
              action: "create",
              type: "goal",
              title: "Bad Goal",
              metadata: { measure: "Target", ratingTypo: 3 },
            },
          },
        }),
      );
      expect(unknownKeyRes.status).toBe(200);
      const unknownKeyJson = await unknownKeyRes.json();
      expect(unknownKeyJson.result.isError).toBe(true);
      expect(unknownKeyJson.result.content[0].text).toContain("ratingTypo");
      expect(mockDb.item.create).not.toHaveBeenCalled();
      expect(store.items.size).toBe(0);

      await mockDb.item.create({
        data: {
          id: "goal-archive-check",
          type: "goal",
          title: "Valid Goal",
          status: "active",
          metadata: JSON.stringify({ measure: "Ship" }),
        },
      });
      mockDb.item.create.mockClear();
      mockDb.item.update.mockClear();

      const archiveBadMetaRes = await POST(
        makeJsonRpcPost({
          id: 702,
          method: "tools/call",
          params: {
            name: "manageItem",
            arguments: {
              action: "archive",
              type: "goal",
              itemId: "goal-archive-check",
              metadata: { author: "Ada" },
            },
          },
        }),
      );
      expect(archiveBadMetaRes.status).toBe(200);
      const archiveBadMetaJson = await archiveBadMetaRes.json();
      expect(archiveBadMetaJson.result.isError).toBe(true);
      expect(archiveBadMetaJson.result.content[0].text).toContain(
        "metadata.author is not valid for goal",
      );
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(store.items.get("goal-archive-check")?.status).toBe("active");
    });

    it("rejects unresolvable domainKey on create and update across life tools and quickCaptureItem without writing, while keeping omitted domainKey defaults", async () => {
      const seededHabit = await mockDb.item.create({
        data: {
          id: "habit-dom-check",
          type: "habit",
          title: "Existing habit",
          domainId: "dom-work",
          status: "active",
        },
      });
      const seededJournal = await mockDb.item.create({
        data: {
          id: "journal-dom-check",
          type: "journal",
          title: "Existing journal",
          domainId: "dom-work",
          status: "active",
        },
      });
      const seededSymptom = await mockDb.item.create({
        data: {
          id: "symptom-dom-check",
          type: "symptom",
          title: "Existing symptom",
          domainId: "dom-work",
          status: "active",
        },
      });
      const seededTask = await mockDb.item.create({
        data: {
          id: "task-dom-check",
          type: "task",
          title: "Existing task",
          domainId: "dom-work",
          status: "active",
        },
      });

      delete store.domains.growth;
      mockDb.item.create.mockClear();
      mockDb.item.update.mockClear();

      const createRejectCases: Array<{
        id: number;
        name: string;
        args: Record<string, unknown>;
      }> = [
        {
          id: 801,
          name: "manageHabit",
          args: { action: "create", title: "Bad domain habit", domainKey: "growth" },
        },
        {
          id: 802,
          name: "manageJournal",
          args: { action: "create", title: "Bad domain journal", domainKey: "growth" },
        },
        {
          id: 803,
          name: "manageSymptom",
          args: { action: "log", title: "Bad domain symptom", domainKey: "growth" },
        },
        {
          id: 804,
          name: "manageTask",
          args: { action: "create", title: "Bad domain task", domainKey: "growth" },
        },
        {
          id: 805,
          name: "quickCaptureItem",
          args: { title: "Bad domain capture", domainKey: "growth" },
        },
      ];

      for (const tc of createRejectCases) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.result.isError).toBe(true);
        expect(json.result.content[0].text).toBe(
          "Unknown domain 'growth': no Domain row with that key",
        );
      }
      expect(mockDb.item.create).not.toHaveBeenCalled();

      const updateRejectCases: Array<{
        id: number;
        name: string;
        itemId: string;
        args: Record<string, unknown>;
      }> = [
        {
          id: 811,
          name: "manageHabit",
          itemId: seededHabit.id,
          args: { action: "update", habitId: seededHabit.id, domainKey: "growth" },
        },
        {
          id: 812,
          name: "manageJournal",
          itemId: seededJournal.id,
          args: { action: "update", journalId: seededJournal.id, domainKey: "growth" },
        },
        {
          id: 813,
          name: "manageSymptom",
          itemId: seededSymptom.id,
          args: { action: "update", symptomId: seededSymptom.id, domainKey: "growth" },
        },
        {
          id: 814,
          name: "manageTask",
          itemId: seededTask.id,
          args: { action: "update", taskId: seededTask.id, domainKey: "growth" },
        },
      ];

      for (const tc of updateRejectCases) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.result.isError).toBe(true);
        expect(json.result.content[0].text).toBe(
          "Unknown domain 'growth': no Domain row with that key",
        );
        expect(store.items.get(tc.itemId)?.domainId).toBe("dom-work");
      }
      expect(mockDb.item.update).not.toHaveBeenCalled();

      // Omitted domainKey behavior remains unchanged: create defaults to "life", update keeps existing domain
      const defaultCreateRes = await POST(
        makeJsonRpcPost({
          id: 821,
          method: "tools/call",
          params: {
            name: "manageHabit",
            arguments: { action: "create", title: "Default Life Habit" },
          },
        }),
      );
      const defaultCreateJson = await defaultCreateRes.json();
      expect(defaultCreateJson.result.isError).not.toBe(true);
      const defaultHabitPayload = JSON.parse(defaultCreateJson.result.content[0].text);
      expect(defaultHabitPayload.habit.domain).toBe("life");
      expect(store.items.get(defaultHabitPayload.habit.id)?.domainId).toBe("dom-life");

      const omitUpdateRes = await POST(
        makeJsonRpcPost({
          id: 822,
          method: "tools/call",
          params: {
            name: "manageHabit",
            arguments: {
              action: "update",
              habitId: seededHabit.id,
              newTitle: "Renamed Work Habit",
            },
          },
        }),
      );
      const omitUpdateJson = await omitUpdateRes.json();
      expect(omitUpdateJson.result.isError).not.toBe(true);
      expect(JSON.parse(omitUpdateJson.result.content[0].text).habit.domain).toBe("work");
      expect(store.items.get(seededHabit.id)?.domainId).toBe("dom-work");

      // Omitted domainKey on life creates and implicit life/finance creates fall back to domainId: null when default rows are absent
      delete store.domains.life;
      mockDb.item.create.mockClear();

      const omittedNoLifeCreates: Array<{
        id: number;
        name: string;
        args: Record<string, unknown>;
        resultKey: string;
      }> = [
        {
          id: 823,
          name: "manageHabit",
          args: { action: "create", title: "No-life Habit" },
          resultKey: "habit",
        },
        {
          id: 824,
          name: "manageJournal",
          args: { action: "create", title: "No-life Journal" },
          resultKey: "entry",
        },
        {
          id: 825,
          name: "manageSymptom",
          args: { action: "log", title: "No-life Symptom" },
          resultKey: "symptom",
        },
        {
          id: 826,
          name: "manageTask",
          args: { action: "create", title: "No-life Task" },
          resultKey: "task",
        },
        {
          id: 827,
          name: "manageContact",
          args: { action: "create", name: "Someone" },
          resultKey: "contact",
        },
      ];

      for (const tc of omittedNoLifeCreates) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        const json = await res.json();
        expect(json.result.isError).not.toBe(true);
        const payload = JSON.parse(json.result.content[0].text);
        expect(payload[tc.resultKey].domain).toBeNull();
        expect(store.items.get(payload[tc.resultKey].id)?.domainId).toBeNull();
      }

      // Explicit domainKey: "life" still rejects when the life row is missing
      mockDb.item.create.mockClear();
      const explicitMissingLifeRes = await POST(
        makeJsonRpcPost({
          id: 828,
          method: "tools/call",
          params: {
            name: "manageHabit",
            arguments: { action: "create", title: "Explicit missing life", domainKey: "life" },
          },
        }),
      );
      const explicitMissingLifeJson = await explicitMissingLifeRes.json();
      expect(explicitMissingLifeJson.result.isError).toBe(true);
      expect(explicitMissingLifeJson.result.content[0].text).toBe(
        "Unknown domain 'life': no Domain row with that key",
      );
      expect(mockDb.item.create).not.toHaveBeenCalled();

      // manageSavingsGoal preserves creation with domainId: null when finance row is absent
      delete store.domains.finance;
      mockDb.item.create.mockClear();
      const missingFinanceGoalRes = await POST(
        makeJsonRpcPost({
          id: 829,
          method: "tools/call",
          params: {
            name: "manageSavingsGoal",
            arguments: { action: "create", title: "Emergency Fund", target: 1_000_000 },
          },
        }),
      );
      const missingFinanceGoalJson = await missingFinanceGoalRes.json();
      expect(missingFinanceGoalJson.result.isError).not.toBe(true);
      const createdGoal = JSON.parse(missingFinanceGoalJson.result.content[0].text);
      expect(store.items.get(createdGoal.goal.id)?.domainId).toBeNull();
    });

    it("errors on list/search tools with unresolvable domainKey instead of returning all domains, while omitted domainKey remains unfiltered", async () => {
      for (const [suffix, domainId] of [
        ["life", "dom-life"],
        ["work", "dom-work"],
      ] as const) {
        await mockDb.item.create({
          data: {
            id: `habit-list-${suffix}`,
            type: "habit",
            title: `Habit ${suffix}`,
            domainId,
            status: "active",
          },
        });
        await mockDb.item.create({
          data: {
            id: `journal-list-${suffix}`,
            type: "journal",
            title: `Journal ${suffix}`,
            domainId,
            status: "active",
          },
        });
        await mockDb.item.create({
          data: {
            id: `symptom-list-${suffix}`,
            type: "symptom",
            title: `Symptom ${suffix}`,
            domainId,
            status: "active",
          },
        });
        await mockDb.item.create({
          data: {
            id: `goal-list-${suffix}`,
            type: "goal",
            title: `Goal ${suffix}`,
            domainId,
            status: "active",
          },
        });
      }
      mockDb.project.findMany.mockResolvedValue([]);

      delete store.domains.growth;
      mockDb.item.findMany.mockClear();
      mockDb.project.findMany.mockClear();

      const listRejectCases: Array<{
        id: number;
        name: string;
        args: Record<string, unknown>;
      }> = [
        { id: 901, name: "manageHabit", args: { action: "list", domainKey: "growth" } },
        { id: 902, name: "manageJournal", args: { action: "list", domainKey: "growth" } },
        { id: 903, name: "manageSymptom", args: { action: "list", domainKey: "growth" } },
        { id: 904, name: "searchItems", args: { domainKey: "growth" } },
        { id: 905, name: "listGoalsAndProjects", args: { domainKey: "growth" } },
      ];

      for (const tc of listRejectCases) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.result.isError).toBe(true);
        expect(json.result.content[0].text).toBe(
          "Unknown domain 'growth': no Domain row with that key",
        );
      }
      expect(mockDb.item.findMany).not.toHaveBeenCalled();
      expect(mockDb.project.findMany).not.toHaveBeenCalled();

      // Omitted domainKey lists across all domains unfiltered
      const listHabitsRes = await POST(
        makeJsonRpcPost({
          id: 911,
          method: "tools/call",
          params: { name: "manageHabit", arguments: { action: "list" } },
        }),
      );
      const listHabitsJson = await listHabitsRes.json();
      expect(listHabitsJson.result.isError).not.toBe(true);
      expect(JSON.parse(listHabitsJson.result.content[0].text)).toMatchObject({
        action: "list",
        count: 2,
        habits: expect.arrayContaining([
          expect.objectContaining({ id: "habit-list-life", domain: "life" }),
          expect.objectContaining({ id: "habit-list-work", domain: "work" }),
        ]),
      });

      const searchAllRes = await POST(
        makeJsonRpcPost({
          id: 912,
          method: "tools/call",
          params: { name: "searchItems", arguments: {} },
        }),
      );
      const searchAllJson = await searchAllRes.json();
      expect(searchAllJson.result.isError).not.toBe(true);
      const searchPayload = JSON.parse(searchAllJson.result.content[0].text);
      expect(searchPayload.items.map((i: { domain: string | null }) => i.domain)).toEqual(
        expect.arrayContaining(["life", "work"]),
      );

      const goalsAllRes = await POST(
        makeJsonRpcPost({
          id: 913,
          method: "tools/call",
          params: { name: "listGoalsAndProjects", arguments: {} },
        }),
      );
      const goalsAllJson = await goalsAllRes.json();
      expect(goalsAllJson.result.isError).not.toBe(true);
      expect(JSON.parse(goalsAllJson.result.content[0].text)).toMatchObject({
        counts: { projects: 0, goals: 2 },
        goals: expect.arrayContaining([
          expect.objectContaining({ id: "goal-list-life", domain: "life" }),
          expect.objectContaining({ id: "goal-list-work", domain: "work" }),
        ]),
      });
    });

    it("rejects unresolvable domainKey on archive, reopen, and get without writing or reading, while preserving omitted-key reopen", async () => {
      const doneTask = await mockDb.item.create({
        data: {
          id: "task-reopen-dom-check",
          type: "task",
          title: "Done work task",
          domainId: "dom-work",
          status: "done",
          completedAt: new Date("2026-12-10T00:00:00.000Z"),
        },
      });
      const activeHabit = await mockDb.item.create({
        data: {
          id: "habit-archive-dom-check",
          type: "habit",
          title: "Active habit",
          domainId: "dom-work",
          status: "active",
        },
      });
      const activeJournal = await mockDb.item.create({
        data: {
          id: "journal-archive-dom-check",
          type: "journal",
          title: "Active journal",
          domainId: "dom-work",
          status: "active",
        },
      });
      const activeSymptom = await mockDb.item.create({
        data: {
          id: "symptom-archive-dom-check",
          type: "symptom",
          title: "Active symptom",
          domainId: "dom-work",
          status: "active",
        },
      });
      const activeTask = await mockDb.item.create({
        data: {
          id: "task-archive-dom-check",
          type: "task",
          title: "Active task",
          domainId: "dom-work",
          status: "active",
        },
      });

      delete store.domains.growth;
      mockDb.item.update.mockClear();
      mockDb.item.findUnique.mockClear();

      const reopenRejectRes = await POST(
        makeJsonRpcPost({
          id: 921,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "reopen", taskId: doneTask.id, domainKey: "growth" },
          },
        }),
      );
      const reopenRejectJson = await reopenRejectRes.json();
      expect(reopenRejectJson.result.isError).toBe(true);
      expect(reopenRejectJson.result.content[0].text).toBe(
        "Unknown domain 'growth': no Domain row with that key",
      );
      expect(store.items.get(doneTask.id)?.status).toBe("done");
      expect(store.items.get(doneTask.id)?.completedAt).not.toBeNull();

      const archiveRejectCases: Array<{
        id: number;
        name: string;
        itemId: string;
        args: Record<string, unknown>;
      }> = [
        {
          id: 922,
          name: "manageHabit",
          itemId: activeHabit.id,
          args: { action: "archive", habitId: activeHabit.id, domainKey: "growth" },
        },
        {
          id: 923,
          name: "manageJournal",
          itemId: activeJournal.id,
          args: { action: "archive", journalId: activeJournal.id, domainKey: "growth" },
        },
        {
          id: 924,
          name: "manageSymptom",
          itemId: activeSymptom.id,
          args: { action: "archive", symptomId: activeSymptom.id, domainKey: "growth" },
        },
        {
          id: 925,
          name: "manageTask",
          itemId: activeTask.id,
          args: { action: "archive", taskId: activeTask.id, domainKey: "growth" },
        },
      ];

      for (const tc of archiveRejectCases) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        const json = await res.json();
        expect(json.result.isError).toBe(true);
        expect(json.result.content[0].text).toBe(
          "Unknown domain 'growth': no Domain row with that key",
        );
        expect(store.items.get(tc.itemId)?.status).toBe("active");
      }
      expect(mockDb.item.update).not.toHaveBeenCalled();

      const getRejectCases: Array<{
        id: number;
        name: string;
        args: Record<string, unknown>;
      }> = [
        {
          id: 926,
          name: "manageJournal",
          args: { action: "get", journalId: activeJournal.id, domainKey: "growth" },
        },
        {
          id: 927,
          name: "manageTask",
          args: { action: "get", taskId: activeTask.id, domainKey: "growth" },
        },
      ];

      for (const tc of getRejectCases) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: tc.name, arguments: tc.args },
          }),
        );
        const json = await res.json();
        expect(json.result.isError).toBe(true);
        expect(json.result.content[0].text).toBe(
          "Unknown domain 'growth': no Domain row with that key",
        );
      }
      expect(mockDb.item.findUnique).not.toHaveBeenCalled();

      // Omitted domainKey reopen succeeds and preserves item's existing domain
      const reopenOkRes = await POST(
        makeJsonRpcPost({
          id: 928,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: { action: "reopen", taskId: doneTask.id },
          },
        }),
      );
      const reopenOkJson = await reopenOkRes.json();
      expect(reopenOkJson.result.isError).not.toBe(true);
      expect(JSON.parse(reopenOkJson.result.content[0].text).task).toMatchObject({
        id: doneTask.id,
        status: "active",
        domain: "work",
        completedAt: null,
      });
      expect(store.items.get(doneTask.id)?.status).toBe("active");
    });

    it("validates domainKey on proposeGoalDecomposition and proposeDailyTimeBlocks before writing PendingAction", async () => {
      let proposalSeq = 0;
      mockDb.pendingAction.create.mockImplementation(
        async ({
          data,
        }: {
          data: {
            source: string;
            channelRef?: unknown;
            actionType: string;
            summary: string;
            payload: Record<string, unknown>;
            status: string;
            expiresAt: Date | null;
          };
        }) => ({
          id: `pa-prop-${++proposalSeq}`,
          source: data.source,
          channelRef: data.channelRef ?? null,
          actionType: data.actionType,
          summary: data.summary,
          payload: data.payload,
          status: data.status,
          expiresAt: data.expiresAt,
          resolvedAt: null,
          resolvedBy: null,
          error: null,
          createdAt: new Date("2026-12-11T01:00:00.000Z"),
          updatedAt: new Date("2026-12-11T01:00:00.000Z"),
        }),
      );

      delete store.domains.growth;
      mockDb.pendingAction.create.mockClear();

      const badGoalRes = await POST(
        makeJsonRpcPost({
          id: 941,
          method: "tools/call",
          params: {
            name: "proposeGoalDecomposition",
            arguments: {
              summary: "Learn Rust",
              goalTitle: "Master Rust basics",
              domainKey: "growth",
              tasks: [{ title: "Read Rust book chapter 1", durationMinutes: 25 }],
            },
          },
        }),
      );
      const badGoalJson = await badGoalRes.json();
      expect(badGoalJson.result.isError).toBe(true);
      expect(badGoalJson.result.content[0].text).toBe(
        "Unknown domain 'growth': no Domain row with that key",
      );

      const badBlockRes = await POST(
        makeJsonRpcPost({
          id: 942,
          method: "tools/call",
          params: {
            name: "proposeDailyTimeBlocks",
            arguments: {
              summary: "Schedule growth block",
              date: "2026-12-11",
              blocks: [
                {
                  title: "Study system design",
                  timeBlockStart: "2026-12-11T09:00:00.000Z",
                  timeBlockEnd: "2026-12-11T09:25:00.000Z",
                  domainKey: "growth",
                },
              ],
            },
          },
        }),
      );
      const badBlockJson = await badBlockRes.json();
      expect(badBlockJson.result.isError).toBe(true);
      expect(badBlockJson.result.content[0].text).toBe(
        "Unknown domain 'growth': no Domain row with that key",
      );

      const mixedBlockRes = await POST(
        makeJsonRpcPost({
          id: 943,
          method: "tools/call",
          params: {
            name: "proposeDailyTimeBlocks",
            arguments: {
              summary: "Mixed blocks",
              date: "2026-12-11",
              blocks: [
                {
                  title: "Work review",
                  timeBlockStart: "2026-12-11T09:00:00.000Z",
                  timeBlockEnd: "2026-12-11T09:25:00.000Z",
                  domainKey: "work",
                },
                {
                  title: "Missing growth block",
                  timeBlockStart: "2026-12-11T10:00:00.000Z",
                  timeBlockEnd: "2026-12-11T10:25:00.000Z",
                  domainKey: "growth",
                },
              ],
            },
          },
        }),
      );
      const mixedBlockJson = await mixedBlockRes.json();
      expect(mixedBlockJson.result.isError).toBe(true);
      expect(mixedBlockJson.result.content[0].text).toBe(
        "Unknown domain 'growth': no Domain row with that key",
      );
      expect(mockDb.pendingAction.create).not.toHaveBeenCalled();

      // Omitted block domainKey and valid domainKey proposals succeed with unchanged payload contracts
      const omittedBlockRes = await POST(
        makeJsonRpcPost({
          id: 944,
          method: "tools/call",
          params: {
            name: "proposeDailyTimeBlocks",
            arguments: {
              summary: "Unscoped focus block",
              date: "2026-12-11",
              blocks: [
                {
                  title: "Deep work session",
                  timeBlockStart: "2026-12-11T11:00:00.000Z",
                  timeBlockEnd: "2026-12-11T11:30:00.000Z",
                },
              ],
            },
          },
        }),
      );
      const omittedBlockJson = await omittedBlockRes.json();
      expect(omittedBlockJson.result.isError).not.toBe(true);
      expect(JSON.parse(omittedBlockJson.result.content[0].text)).toMatchObject({
        pendingActionId: "pa-prop-1",
        status: "pending",
        actionType: "time_block",
        blockCount: 1,
      });

      const validGoalRes = await POST(
        makeJsonRpcPost({
          id: 945,
          method: "tools/call",
          params: {
            name: "proposeGoalDecomposition",
            arguments: {
              summary: "Ship Q1 API",
              goalTitle: "Ship Q1 API",
              domainKey: "work",
              tasks: [{ title: "Write integration tests", durationMinutes: 25 }],
            },
          },
        }),
      );
      const validGoalJson = await validGoalRes.json();
      expect(validGoalJson.result.isError).not.toBe(true);
      expect(JSON.parse(validGoalJson.result.content[0].text)).toMatchObject({
        pendingActionId: "pa-prop-2",
        status: "pending",
        actionType: "decompose_goal",
        taskCount: 1,
      });
      expect(mockDb.pendingAction.create).toHaveBeenCalledTimes(2);
    });

    it("quickCaptureItem defaults to idea/inbox with normalized obligations and activates on explicit commit", async () => {
      const defaultRes = await POST(
        makeJsonRpcPost({
          id: 960,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Learn pottery",
              domainKey: "growth",
              hardDeadline: true,
              promisedTo: "Minh",
            },
          },
        }),
      );
      const defaultJson = await defaultRes.json();
      expect(defaultJson.result.isError).not.toBe(true);
      const defaultBody = JSON.parse(defaultJson.result.content[0].text);
      expect(defaultBody).toMatchObject({
        captured: true,
        item: {
          title: "Learn pottery",
          status: "inbox",
          commitment: "idea",
          hardDeadline: false,
          promisedTo: null,
        },
      });

      const commitRes = await POST(
        makeJsonRpcPost({
          id: 961,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Send contract",
              domainKey: "work",
              commitment: "commit",
              hardDeadline: true,
              promisedTo: "  Lan ",
            },
          },
        }),
      );
      const commitJson = await commitRes.json();
      expect(commitJson.result.isError).not.toBe(true);
      const commitBody = JSON.parse(commitJson.result.content[0].text);
      expect(commitBody).toMatchObject({
        captured: true,
        item: {
          title: "Send contract",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Lan",
        },
      });
    });

    it("quickCaptureItem and manageTask promote idea to commit on status=active without explicit commitment", async () => {
      const activeDefaultRes = await POST(
        makeJsonRpcPost({
          id: 962,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Send invoice",
              domainKey: "work",
              status: "active",
            },
          },
        }),
      );
      const activeDefaultJson = await activeDefaultRes.json();
      expect(activeDefaultJson.result.isError).not.toBe(true);
      const activeDefaultBody = JSON.parse(activeDefaultJson.result.content[0].text);
      expect(activeDefaultBody).toMatchObject({
        captured: true,
        item: {
          title: "Send invoice",
          status: "active",
          commitment: "commit",
        },
      });
      expect(store.items.get(activeDefaultBody.item.id)).toMatchObject({
        status: "active",
        commitment: "commit",
      });

      const activePromisedRes = await POST(
        makeJsonRpcPost({
          id: 963,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Promised active task",
              domainKey: "work",
              status: "active",
              hardDeadline: true,
              promisedTo: "  An  ",
            },
          },
        }),
      );
      const activePromisedJson = await activePromisedRes.json();
      expect(activePromisedJson.result.isError).not.toBe(true);
      const activePromisedBody = JSON.parse(activePromisedJson.result.content[0].text);
      expect(activePromisedBody).toMatchObject({
        captured: true,
        item: {
          title: "Promised active task",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "An",
        },
      });

      const explicitIdeaRes = await POST(
        makeJsonRpcPost({
          id: 964,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Active explicit idea",
              domainKey: "growth",
              status: "active",
              commitment: "idea",
              hardDeadline: true,
              promisedTo: "Minh",
            },
          },
        }),
      );
      const explicitIdeaJson = await explicitIdeaRes.json();
      expect(explicitIdeaJson.result.isError).not.toBe(true);
      const explicitIdeaBody = JSON.parse(explicitIdeaJson.result.content[0].text);
      expect(explicitIdeaBody).toMatchObject({
        captured: true,
        item: {
          title: "Active explicit idea",
          status: "active",
          commitment: "idea",
          hardDeadline: false,
          promisedTo: null,
        },
      });

      const explicitWantRes = await POST(
        makeJsonRpcPost({
          id: 965,
          method: "tools/call",
          params: {
            name: "quickCaptureItem",
            arguments: {
              title: "Active explicit want",
              domainKey: "growth",
              status: "active",
              commitment: "want",
            },
          },
        }),
      );
      const explicitWantJson = await explicitWantRes.json();
      expect(explicitWantJson.result.isError).not.toBe(true);
      const explicitWantBody = JSON.parse(explicitWantJson.result.content[0].text);
      expect(explicitWantBody).toMatchObject({
        captured: true,
        item: {
          title: "Active explicit want",
          status: "active",
          commitment: "want",
        },
      });

      await mockDb.item.create({
        data: {
          id: "inbox-idea-1",
          type: "task",
          title: "Inbox idea to activate",
          domainId: "dom-work",
          status: "inbox",
          commitment: "idea",
        },
      });
      await mockDb.item.create({
        data: {
          id: "inbox-idea-2",
          type: "task",
          title: "Inbox idea kept explicit",
          domainId: "dom-work",
          status: "inbox",
          commitment: "idea",
        },
      });

      const activateTaskRes = await POST(
        makeJsonRpcPost({
          id: 966,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "inbox-idea-1",
              status: "active",
            },
          },
        }),
      );
      const activateTaskJson = await activateTaskRes.json();
      expect(activateTaskJson.result.isError).not.toBe(true);
      expect(JSON.parse(activateTaskJson.result.content[0].text)).toMatchObject({
        action: "update",
        task: {
          id: "inbox-idea-1",
          status: "active",
          commitment: "commit",
        },
      });
      expect(store.items.get("inbox-idea-1")).toMatchObject({
        status: "active",
        commitment: "commit",
      });

      const keepIdeaTaskRes = await POST(
        makeJsonRpcPost({
          id: 967,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "inbox-idea-2",
              status: "active",
              commitment: "idea",
            },
          },
        }),
      );
      const keepIdeaTaskJson = await keepIdeaTaskRes.json();
      expect(keepIdeaTaskJson.result.isError).not.toBe(true);
      expect(JSON.parse(keepIdeaTaskJson.result.content[0].text)).toMatchObject({
        action: "update",
        task: {
          id: "inbox-idea-2",
          status: "active",
          commitment: "idea",
        },
      });
      expect(store.items.get("inbox-idea-2")).toMatchObject({
        status: "active",
        commitment: "idea",
      });
    });

    it("manageTask enforces ask-first guard on hardDeadline/promisedTo without writing, allows confirmed edits, and leaves soft tasks unchanged", async () => {
      const initialDue = new Date("2026-12-15T10:00:00.000Z");
      const initialScheduled = new Date("2026-12-14T09:00:00.000Z");
      const initialBlockStart = new Date("2026-12-14T09:00:00.000Z");
      const initialBlockEnd = new Date("2026-12-14T10:00:00.000Z");

      await mockDb.item.create({
        data: {
          id: "task-hard",
          type: "task",
          title: "Nộp hồ sơ",
          domainId: "dom-work",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Lan",
          dueDate: initialDue,
          scheduledAt: initialScheduled,
          timeBlockStart: initialBlockStart,
          timeBlockEnd: initialBlockEnd,
        },
      });
      await mockDb.item.create({
        data: {
          id: "task-soft",
          type: "task",
          title: "Dọn bàn làm việc",
          domainId: "dom-life",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          dueDate: initialDue,
        },
      });

      mockDb.item.update.mockClear();

      const blockedCalls: Array<{ id: number; args: Record<string, unknown> }> = [
        {
          id: 970,
          args: { action: "update", taskId: "task-hard", dueDate: "2026-12-20T10:00:00.000Z" },
        },
        {
          id: 971,
          args: {
            action: "update",
            taskId: "task-hard",
            scheduledAt: "2026-12-16T09:00:00.000Z",
          },
        },
        {
          id: 972,
          args: {
            action: "update",
            taskId: "task-hard",
            timeBlockStart: "2026-12-16T09:00:00.000Z",
            timeBlockEnd: "2026-12-16T10:00:00.000Z",
          },
        },
        {
          id: 973,
          args: { action: "update", taskId: "task-hard", status: "snoozed" },
        },
        {
          id: 974,
          args: { action: "update", taskId: "task-hard", status: "archived" },
        },
        {
          id: 975,
          args: { action: "archive", taskId: "task-hard" },
        },
      ];

      for (const tc of blockedCalls) {
        const res = await POST(
          makeJsonRpcPost({
            id: tc.id,
            method: "tools/call",
            params: { name: "manageTask", arguments: tc.args },
          }),
        );
        const json = await res.json();
        expect(json.result.isError).not.toBe(true);
        const payload = JSON.parse(json.result.content[0].text);
        expect(payload).toMatchObject({
          ok: false,
          needsConfirmation: true,
        });
        expect(payload.message).toContain("Lan");
        expect(payload.message).toContain("Hỏi người dùng trước khi dời");
      }
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(store.items.get("task-hard")?.dueDate?.toISOString()).toBe(initialDue.toISOString());
      expect(store.items.get("task-hard")?.status).toBe("active");

      // Non-schedule update (renaming) succeeds without confirmedByUser
      const renameRes = await POST(
        makeJsonRpcPost({
          id: 976,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "task-hard",
              newTitle: "Nộp hồ sơ bản cuối",
            },
          },
        }),
      );
      expect(JSON.parse((await renameRes.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: { title: "Nộp hồ sơ bản cuối", hardDeadline: true, promisedTo: "Lan" },
      });

      // With confirmedByUser: true, schedule change succeeds
      const confirmedRes = await POST(
        makeJsonRpcPost({
          id: 977,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "task-hard",
              dueDate: "2026-12-20T10:00:00.000Z",
              confirmedByUser: true,
            },
          },
        }),
      );
      expect(JSON.parse((await confirmedRes.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: { dueDate: "2026-12-20T10:00:00.000Z" },
      });
      expect(store.items.get("task-hard")?.dueDate?.toISOString()).toBe("2026-12-20T10:00:00.000Z");

      // Soft item behaves unchanged: can change dueDate and archive without confirmedByUser
      const softRes = await POST(
        makeJsonRpcPost({
          id: 978,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "task-soft",
              dueDate: "2026-12-22T10:00:00.000Z",
            },
          },
        }),
      );
      expect(JSON.parse((await softRes.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: { id: "task-soft", dueDate: "2026-12-22T10:00:00.000Z" },
      });

      // Obligation invariant on manageTask create/update: idea/want always clears obligations
      const ideaCreateRes = await POST(
        makeJsonRpcPost({
          id: 979,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "create",
              title: "Ý tưởng có hạn giả",
              commitment: "idea",
              hardDeadline: true,
              promisedTo: "Minh",
            },
          },
        }),
      );
      const ideaCreateBody = JSON.parse((await ideaCreateRes.json()).result.content[0].text);
      expect(ideaCreateBody).toMatchObject({
        action: "create",
        task: {
          commitment: "idea",
          hardDeadline: false,
          promisedTo: null,
        },
      });
      expect(store.items.get(ideaCreateBody.task.id)).toMatchObject({
        commitment: "idea",
        hardDeadline: false,
        promisedTo: null,
      });

      const demoteRes = await POST(
        makeJsonRpcPost({
          id: 981,
          method: "tools/call",
          params: {
            name: "manageTask",
            arguments: {
              action: "update",
              taskId: "task-hard",
              commitment: "want",
            },
          },
        }),
      );
      expect(JSON.parse((await demoteRes.json()).result.content[0].text)).toMatchObject({
        action: "update",
        task: {
          id: "task-hard",
          commitment: "want",
          hardDeadline: false,
          promisedTo: null,
        },
      });
      expect(store.items.get("task-hard")).toMatchObject({
        commitment: "want",
        hardDeadline: false,
        promisedTo: null,
      });
    });

    it("proposeGuiltFreeReschedule annotates updates with hardDeadline, promisedTo, and currentDueDate in PendingAction", async () => {
      let seq = 0;
      mockDb.pendingAction.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: `pa-resched-${++seq}`,
          status: "pending",
          ...data,
        }),
      );

      await mockDb.item.create({
        data: {
          id: "res-hard",
          type: "task",
          title: "Gửi báo giá",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Anh Nam",
          dueDate: new Date("2026-12-13T10:00:00.000Z"),
        },
      });
      await mockDb.item.create({
        data: {
          id: "res-soft",
          type: "task",
          title: "Đọc bài viết",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          dueDate: null,
        },
      });

      const res = await POST(
        makeJsonRpcPost({
          id: 980,
          method: "tools/call",
          params: {
            name: "proposeGuiltFreeReschedule",
            arguments: {
              summary: "Dời 2 việc sang ngày mai",
              slipReason: "low_energy",
              updates: [
                { itemId: "res-hard", dueDate: "2026-12-14T10:00:00.000Z" },
                { itemId: "res-soft", dueDate: "2026-12-15T10:00:00.000Z" },
              ],
            },
          },
        }),
      );
      const json = await res.json();
      expect(json.result.isError).not.toBe(true);
      expect(mockDb.pendingAction.create).toHaveBeenCalledTimes(1);
      const createCall = mockDb.pendingAction.create.mock.calls[0]?.[0] as {
        data: { actionType: string; payload: { updates: unknown[] } };
      };
      expect(createCall.data.actionType).toBe("reschedule");
      expect(createCall.data.payload.updates).toEqual([
        {
          itemId: "res-hard",
          dueDate: "2026-12-14T10:00:00.000Z",
          hardDeadline: true,
          promisedTo: "Anh Nam",
          currentDueDate: "2026-12-13T10:00:00.000Z",
        },
        {
          itemId: "res-soft",
          dueDate: "2026-12-15T10:00:00.000Z",
          hardDeadline: false,
          promisedTo: null,
          currentDueDate: null,
        },
      ]);
      // Propose never mutates Item rows directly
      expect(store.items.get("res-hard")?.dueDate?.toISOString()).toBe("2026-12-13T10:00:00.000Z");
    });
  });

  it("retrieves procrastination_rescue prompt and executes suggestNextTask and unstickMe via tools/call", async () => {
    const promptRes = await POST(
      makeJsonRpcPost({
        id: 950,
        method: "prompts/get",
        params: {
          name: "procrastination_rescue",
          arguments: { task: "viết báo cáo" },
        },
      }),
    );
    const promptJson = await promptRes.json();
    expect(promptRes.status).toBe(200);
    expect(promptJson.result.messages[0].content.text).toContain("unstickMe");
    expect(promptJson.result.messages[0].content.text).toContain("viết báo cáo");
    expect(promptJson.result.messages[0].content.text).toContain("3. Once I share the obstacle");
    expect(promptJson.result.messages[0].content.text).toContain(
      "4. Then offer one If–Then sentence from the returned `ifThen`",
    );
    expect(promptJson.result.messages[0].content.text).toContain("Do not save it");

    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "task-main",
        title: "Viết báo cáo tuần",
        dueDate: new Date("2026-12-13T09:00:00.000Z"),
        priority: 3,
        energy: 2,
        durationMinutes: 45,
        rescheduleCount: 1,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "work" },
      },
      {
        id: "task-light",
        title: "Dọn inbox",
        dueDate: null,
        priority: 1,
        energy: 1,
        durationMinutes: 10,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "life" },
      },
    ]);

    const suggestRes = await POST(
      makeJsonRpcPost({
        id: 951,
        method: "tools/call",
        params: {
          name: "suggestNextTask",
          arguments: { energy: 1 },
        },
      }),
    );
    const suggestJson = await suggestRes.json();
    expect(suggestRes.status).toBe(200);
    expect(suggestJson.result.isError).not.toBe(true);
    const suggestPayload = JSON.parse(suggestJson.result.content[0].text);
    expect(suggestPayload).toMatchObject({
      main: { id: "task-main", title: "Viết báo cáo tuần" },
      light: { id: "task-light", title: "Dọn inbox" },
      intensity: "light",
    });

    const unstickRow = {
      id: "task-main",
      type: "task",
      title: "Viết báo cáo tuần",
      status: "active",
      dueDate: new Date("2026-12-13T09:00:00.000Z"),
      durationMinutes: 45,
      rescheduleCount: 3,
      lastSlipReason: null,
      hardDeadline: false,
      promisedTo: null,
    };
    mockDb.item.findMany.mockResolvedValueOnce([unstickRow]);

    const askRes = await POST(
      makeJsonRpcPost({
        id: 952,
        method: "tools/call",
        params: {
          name: "unstickMe",
          arguments: { query: "báo cáo" },
        },
      }),
    );
    const askJson = await askRes.json();
    expect(askRes.status).toBe(200);
    expect(askJson.result.isError).not.toBe(true);
    const askPayload = JSON.parse(askJson.result.content[0].text);
    expect(askPayload.found).toBe(true);
    expect(askPayload.stillWorthIt).toBe(true);
    expect(askPayload.ask.options).toHaveLength(6);
    expect(mockDb.item.update).not.toHaveBeenCalled();

    mockDb.item.findUnique.mockResolvedValueOnce(unstickRow);
    mockDb.item.update.mockResolvedValueOnce({ ...unstickRow, lastSlipReason: "too_big" });

    const resolveRes = await POST(
      makeJsonRpcPost({
        id: 953,
        method: "tools/call",
        params: {
          name: "unstickMe",
          arguments: { itemId: "task-main", reason: "too_big" },
        },
      }),
    );
    const resolveJson = await resolveRes.json();
    expect(resolveRes.status).toBe(200);
    expect(resolveJson.result.isError).not.toBe(true);
    const resolvePayload = JSON.parse(resolveJson.result.content[0].text);
    expect(resolvePayload.found).toBe(true);
    expect(resolvePayload.stillWorthIt).toBe(true);
    expect(resolvePayload.strategy.reason).toBe("too_big");
    expect(resolvePayload.strategy.instruction.endsWith("Việc này còn đáng làm không?")).toBe(true);
    expect(mockDb.item.update).toHaveBeenCalledWith({
      where: { id: "task-main" },
      data: { lastSlipReason: "too_big" },
    });
  });
});
