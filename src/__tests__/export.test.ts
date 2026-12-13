import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface ExportRouteServerHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
}

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    item: {
      findMany: vi.fn(),
    },
    review: {
      findMany: vi.fn(),
    },
    financeTransaction: {
      findMany: vi.fn(),
    },
    financeAccount: {
      findMany: vi.fn(),
    },
    financeBudget: {
      findMany: vi.fn(),
    },
    userMemory: {
      findMany: vi.fn(),
    },
    pendingAction: {
      findMany: vi.fn(),
    },
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as ExportRoute } from "@/routes/api/export";

function getExportGetHandler() {
  const server = ExportRoute.options.server as { handlers?: ExportRouteServerHandlers } | undefined;
  const get = server?.handlers?.GET;
  if (!get) throw new Error("ExportRoute GET handler is missing");
  return get;
}

function decimalLike(raw: string): { toString: () => string } {
  return {
    toString: () => raw,
  };
}

describe("GET /api/export", () => {
  const GET = getExportGetHandler();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T08:30:00.000Z"));
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 401 without auth and accepts API token auth", async () => {
    mockRequireAuth.mockResolvedValueOnce(null);

    const unauthReq = new Request("http://localhost/api/export?type=transactions");
    const unauthRes = await GET({ request: unauthReq });

    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({ error: "Unauthorized" });
    expect(mockRequireAuth).toHaveBeenCalledWith(unauthReq, { allowApiToken: true });
    expect(mockDb.financeTransaction.findMany).not.toHaveBeenCalled();

    mockRequireAuth.mockResolvedValueOnce({
      userId: "user-1",
      twoFactorVerified: true,
      via: "api-token",
    });
    mockDb.userMemory.findMany.mockResolvedValueOnce([]);

    const tokenReq = new Request("http://localhost/api/export?type=memories", {
      headers: { Authorization: "Bearer los_test_token" },
    });
    const tokenRes = await GET({ request: tokenReq });

    expect(tokenRes.status).toBe(200);
    expect(mockRequireAuth).toHaveBeenLastCalledWith(tokenReq, { allowApiToken: true });
  });

  it("returns 400 on unknown export type without querying the database", async () => {
    for (const unknownType of ["bogus", "constructor"]) {
      const res = await GET({
        request: new Request(`http://localhost/api/export?type=${unknownType}`),
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error:
          "Unknown export type. Use finance, reviews, items, transactions, accounts, budgets, memories, or actions.",
      });
    }
    expect(mockDb.item.findMany).not.toHaveBeenCalled();
    expect(mockDb.review.findMany).not.toHaveBeenCalled();
    expect(mockDb.financeTransaction.findMany).not.toHaveBeenCalled();
    expect(mockDb.financeAccount.findMany).not.toHaveBeenCalled();
    expect(mockDb.financeBudget.findMany).not.toHaveBeenCalled();
    expect(mockDb.userMemory.findMany).not.toHaveBeenCalled();
    expect(mockDb.pendingAction.findMany).not.toHaveBeenCalled();
  });

  it("exports transactions with Decimal string precision and CSV escaping", async () => {
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([
      {
        id: "tx-1",
        kind: "expense",
        amount: decimalLike("1500000.5"),
        currency: "VND",
        category: "Food & Dining",
        note: 'Lunch, "team"\nreceipt',
        occurredAt: new Date("2026-06-14T11:20:00.000Z"),
        accountId: "acc-1",
        account: { name: "Main Bank" },
        projectId: null,
        recurringRule: "FREQ=MONTHLY",
      },
      {
        id: "tx-2",
        kind: "income",
        amount: decimalLike("50000.00"),
        currency: "VND",
        category: "Refund",
        note: null,
        occurredAt: new Date("2026-06-10T00:00:00.000Z"),
        accountId: null,
        account: null,
        projectId: null,
        recurringRule: null,
      },
    ]);

    const res = await GET({
      request: new Request("http://localhost/api/export?type=transactions"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-transactions-2026-06-15.csv"',
    );
    expect(mockDb.financeTransaction.findMany).toHaveBeenCalledWith({
      orderBy: { occurredAt: "desc" },
      include: { account: { select: { name: true } } },
    });
    expect(await res.text()).toBe(
      [
        "Date,Kind,Amount,Currency,Category,Note,Account,RecurringRule",
        '2026-06-14,expense,1500000.5,VND,Food & Dining,"Lunch, ""team""\nreceipt",Main Bank,FREQ=MONTHLY',
        "2026-06-10,income,50000.00,VND,Refund,,,",
      ].join("\n"),
    );
  });

  it("exports accounts with Decimal balance and CSV escaping", async () => {
    mockDb.financeAccount.findMany.mockResolvedValueOnce([
      {
        id: "acc-1",
        name: 'Cash, "VND"\nWallet',
        type: "cash",
        balance: decimalLike("999999999999.99"),
        currency: "VND",
      },
    ]);

    const res = await GET({
      request: new Request("http://localhost/api/export?type=accounts"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-accounts-2026-06-15.csv"',
    );
    expect(mockDb.financeAccount.findMany).toHaveBeenCalledWith({
      orderBy: { name: "asc" },
    });
    expect(await res.text()).toBe(
      ["Name,Type,Balance,Currency", '"Cash, ""VND""\nWallet",cash,999999999999.99,VND'].join("\n"),
    );
  });

  it("exports budgets with Decimal limitAmount and CSV escaping", async () => {
    mockDb.financeBudget.findMany.mockResolvedValueOnce([
      {
        id: "b-1",
        month: "2026-06",
        category: 'Food, "Out"\nDining',
        limitAmount: decimalLike("5000000.50"),
        currency: "VND",
      },
    ]);

    const res = await GET({
      request: new Request("http://localhost/api/export?type=budgets"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-budgets-2026-06-15.csv"',
    );
    expect(mockDb.financeBudget.findMany).toHaveBeenCalledWith({
      orderBy: [{ month: "desc" }, { category: "asc" }],
    });
    expect(await res.text()).toBe(
      ["Month,Category,Limit,Currency", '2026-06,"Food, ""Out""\nDining",5000000.50,VND'].join(
        "\n",
      ),
    );
  });

  it("exports memories preserving zero confidence and full ISO UpdatedAt", async () => {
    mockDb.userMemory.findMany.mockResolvedValueOnce([
      {
        id: "m-1",
        category: "preference",
        key: "lunch_spot",
        value: 'Pho, "Thin"\nextra herbs',
        confidence: 0.85,
        source: "explicit",
        evidenceCount: 1,
        lastObservedAt: new Date("2026-06-14T09:15:30.123Z"),
        expiresAt: null,
        updatedAt: new Date("2026-06-14T09:15:30.123Z"),
      },
      {
        id: "m-2",
        category: "work",
        key: "standup",
        value: "9am",
        confidence: 0,
        source: "slip_event",
        evidenceCount: 4,
        lastObservedAt: new Date("2026-05-31T00:00:00.000Z"),
        expiresAt: new Date("2026-08-29T00:00:00.000Z"),
        updatedAt: new Date("2026-06-01T00:00:00.000Z"),
      },
    ]);

    const res = await GET({
      request: new Request("http://localhost/api/export?type=memories"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-memories-2026-06-15.csv"',
    );
    expect(mockDb.userMemory.findMany).toHaveBeenCalledWith({
      orderBy: [{ category: "asc" }, { key: "asc" }],
    });
    expect(await res.text()).toBe(
      [
        "Category,Key,Value,Source,EvidenceCount,Confidence,LastObservedAt,ExpiresAt,UpdatedAt",
        'preference,lunch_spot,"Pho, ""Thin""\nextra herbs",explicit,1,0.85,2026-06-14T09:15:30.123Z,,2026-06-14T09:15:30.123Z',
        "work,standup,9am,slip_event,4,0,2026-05-31T00:00:00.000Z,2026-08-29T00:00:00.000Z,2026-06-01T00:00:00.000Z",
      ].join("\n"),
    );
  });

  it("exports actions with full ISO timestamps and never exposes payload or channelRef", async () => {
    mockDb.pendingAction.findMany.mockResolvedValueOnce([
      {
        id: "act-1",
        source: "slack",
        channelRef: { channel: "C_SECRET_CHANNEL", ts: "1700.99" },
        actionType: "create_item",
        summary: 'Add task, "Review"\nnotes',
        payload: { secret: "DO_NOT_LEAK_PAYLOAD", title: "Hidden" },
        status: "failed",
        expiresAt: new Date("2026-06-15T12:00:00.000Z"),
        resolvedAt: new Date("2026-06-14T16:45:00.000Z"),
        resolvedBy: "user-1",
        error: 'Failed: bad "input",\nretry',
        createdAt: new Date("2026-06-14T16:00:00.000Z"),
      },
      {
        id: "act-2",
        source: "web",
        channelRef: null,
        actionType: "log_transaction",
        summary: "Log coffee",
        payload: { amount: 50000 },
        status: "pending",
        expiresAt: null,
        resolvedAt: null,
        resolvedBy: null,
        error: null,
        createdAt: new Date("2026-06-15T07:00:00.000Z"),
      },
    ]);

    const res = await GET({
      request: new Request("http://localhost/api/export?type=actions"),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-actions-2026-06-15.csv"',
    );
    expect(mockDb.pendingAction.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: "desc" },
    });

    const body = await res.text();
    expect(body).not.toContain("DO_NOT_LEAK_PAYLOAD");
    expect(body).not.toContain("C_SECRET_CHANNEL");
    expect(body).toBe(
      [
        "CreatedAt,Source,ActionType,Summary,Status,ExpiresAt,ResolvedAt,ResolvedBy,Error",
        '2026-06-14T16:00:00.000Z,slack,create_item,"Add task, ""Review""\nnotes",failed,2026-06-15T12:00:00.000Z,2026-06-14T16:45:00.000Z,user-1,"Failed: bad ""input"",\nretry"',
        "2026-06-15T07:00:00.000Z,web,log_transaction,Log coffee,pending,,,,",
      ].join("\n"),
    );
  });

  it("preserves exact output and headers for existing finance (and default), reviews, and items exports", async () => {
    const financeRecords = [
      {
        title: 'Rent, "June"',
        metadata: JSON.stringify({ kind: "expense", amount: 12000000, recurring: "monthly" }),
        dueDate: new Date("2026-06-01T00:00:00.000Z"),
        status: "active",
        domain: { name: "Finance" },
        project: { name: "Home" },
      },
      {
        title: "Bonus",
        metadata: null,
        dueDate: null,
        status: "done",
        domain: null,
        project: null,
      },
    ];
    const expectedFinanceCsv = [
      "Title,Kind,Amount,Recurrence,Date,Status,Domain,Project",
      '"Rent, ""June""",expense,12000000,monthly,2026-06-01,active,Finance,Home',
      "Bonus,,,one-time,,done,,",
    ].join("\n");

    mockDb.item.findMany.mockResolvedValueOnce(financeRecords);
    const financeRes = await GET({
      request: new Request("http://localhost/api/export?type=finance"),
    });
    expect(financeRes.status).toBe(200);
    expect(financeRes.headers.get("Content-Type")).toBe("text/csv");
    expect(financeRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-finances-2026-06-15.csv"',
    );
    expect(mockDb.item.findMany).toHaveBeenLastCalledWith({
      where: { type: "finance" },
      orderBy: { dueDate: "asc" },
      include: { domain: true, project: { select: { name: true } } },
    });
    expect(await financeRes.text()).toBe(expectedFinanceCsv);

    mockDb.item.findMany.mockResolvedValueOnce(financeRecords);
    const defaultRes = await GET({ request: new Request("http://localhost/api/export") });
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-finances-2026-06-15.csv"',
    );
    expect(await defaultRes.text()).toBe(expectedFinanceCsv);

    mockDb.review.findMany.mockResolvedValueOnce([
      {
        type: "daily",
        date: new Date("2026-06-14T00:00:00.000Z"),
        mood: 4,
        energy: 3,
        wins: 'Shipped, "PR"',
        challenges: null,
        learnings: "Test early",
        gratitude: "Coffee",
        priorities: JSON.stringify(["Focus", "Sleep"]),
        notes: "Good day",
      },
    ]);
    const reviewsRes = await GET({
      request: new Request("http://localhost/api/export?type=reviews"),
    });
    expect(reviewsRes.status).toBe(200);
    expect(reviewsRes.headers.get("Content-Type")).toBe("text/csv");
    expect(reviewsRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-reviews-2026-06-15.csv"',
    );
    expect(mockDb.review.findMany).toHaveBeenCalledWith({ orderBy: { date: "desc" } });
    expect(await reviewsRes.text()).toBe(
      [
        "Type,Date,Mood,Energy,Wins,Challenges,Learnings,Gratitude,Priorities,Notes",
        'daily,2026-06-14,4,3,"Shipped, ""PR""",,Test early,Coffee,Focus | Sleep,Good day',
      ].join("\n"),
    );

    mockDb.item.findMany.mockResolvedValueOnce([
      {
        type: "note",
        title: 'Spec, "v1"',
        status: "active",
        priority: 2,
        domain: { name: "Work" },
        project: null,
        dueDate: new Date("2026-06-20T00:00:00.000Z"),
        completedAt: null,
        content: `Line 1\n${"a".repeat(250)}`,
      },
    ]);
    const itemsRes = await GET({
      request: new Request("http://localhost/api/export?type=items"),
    });
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.headers.get("Content-Type")).toBe("text/csv");
    expect(itemsRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="lifeos-items-2026-06-15.csv"',
    );
    expect(mockDb.item.findMany).toHaveBeenLastCalledWith({
      orderBy: { createdAt: "desc" },
      include: { domain: true, project: { select: { name: true } } },
      take: 1000,
    });
    expect(await itemsRes.text()).toBe(
      [
        "Type,Title,Status,Priority,Domain,Project,DueDate,CompletedDate,Content",
        `note,"Spec, ""v1""",active,2,Work,,2026-06-20,,Line 1 ${"a".repeat(193)}`,
      ].join("\n"),
    );
  });

  it("quotes bare carriage returns, neutralizes formula-like text cells, and keeps numeric Decimals numeric on new exports", async () => {
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([
      {
        id: "tx-cr",
        kind: "expense",
        amount: decimalLike("1500000.5"),
        currency: "VND",
        category: "=SUM(A1:A2)",
        note: "Receipt\rStore A",
        occurredAt: new Date("2026-06-14T00:00:00.000Z"),
        accountId: null,
        account: { name: "+1+1" },
        projectId: null,
        recurringRule: "-1+1",
      },
      {
        id: "tx-formula",
        kind: "income",
        amount: decimalLike("250000"),
        currency: "VND",
        category: "@SUM(1,2)",
        note: "\t=1+1",
        occurredAt: new Date("2026-06-13T00:00:00.000Z"),
        accountId: null,
        account: { name: "\r=1+1" },
        projectId: null,
        recurringRule: " =1+1",
      },
    ]);
    const txRes = await GET({
      request: new Request("http://localhost/api/export?type=transactions"),
    });
    expect(txRes.status).toBe(200);
    expect(await txRes.text()).toBe(
      [
        "Date,Kind,Amount,Currency,Category,Note,Account,RecurringRule",
        "2026-06-14,expense,1500000.5,VND,'=SUM(A1:A2),\"Receipt\rStore A\",'+1+1,'-1+1",
        "2026-06-13,income,250000,VND,\"'@SUM(1,2)\",'\t=1+1,\"'\r=1+1\",' =1+1",
      ].join("\n"),
    );

    mockDb.financeAccount.findMany.mockResolvedValueOnce([
      {
        id: "acc-neg",
        name: '=HYPERLINK("http://evil")',
        type: "credit",
        balance: decimalLike("-250000.50"),
        currency: "VND",
      },
    ]);
    const accRes = await GET({
      request: new Request("http://localhost/api/export?type=accounts"),
    });
    expect(accRes.status).toBe(200);
    expect(await accRes.text()).toBe(
      ["Name,Type,Balance,Currency", '"\'=HYPERLINK(""http://evil"")",credit,-250000.50,VND'].join(
        "\n",
      ),
    );

    mockDb.userMemory.findMany.mockResolvedValueOnce([
      {
        id: "mem-f",
        category: "note",
        key: "formula",
        value: "=cmd|'/C calc'!A0",
        confidence: 1,
        source: "explicit",
        evidenceCount: 1,
        lastObservedAt: new Date("2026-06-14T00:00:00.000Z"),
        expiresAt: null,
        updatedAt: new Date("2026-06-14T00:00:00.000Z"),
      },
    ]);
    const memRes = await GET({
      request: new Request("http://localhost/api/export?type=memories"),
    });
    expect(memRes.status).toBe(200);
    expect(await memRes.text()).toBe(
      [
        "Category,Key,Value,Source,EvidenceCount,Confidence,LastObservedAt,ExpiresAt,UpdatedAt",
        "note,formula,'=cmd|'/C calc'!A0,explicit,1,1,2026-06-14T00:00:00.000Z,,2026-06-14T00:00:00.000Z",
      ].join("\n"),
    );

    // Legacy export preserves pre-existing byte behavior
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        title: "=SUM(1,2)",
        metadata: JSON.stringify({ kind: "expense", amount: -100, recurring: "one-time" }),
        dueDate: null,
        status: "active",
        domain: null,
        project: null,
      },
    ]);
    const legacyRes = await GET({
      request: new Request("http://localhost/api/export?type=finance"),
    });
    expect(legacyRes.status).toBe(200);
    expect(await legacyRes.text()).toBe(
      [
        "Title,Kind,Amount,Recurrence,Date,Status,Domain,Project",
        '"=SUM(1,2)",expense,-100,one-time,,active,,',
      ].join("\n"),
    );
  });
});
