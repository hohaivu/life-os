import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth, mockPostSlackMessage, mockRunScheduler } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    item: {
      count: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
    project: {
      count: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    domain: {
      findMany: vi.fn(),
    },
    review: {
      findMany: vi.fn(),
    },
    financeTransaction: {
      findMany: vi.fn(),
      aggregate: vi.fn(),
    },
    financeBudget: {
      findMany: vi.fn(),
    },
    financeAccount: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    notificationLog: {
      create: vi.fn(),
    },
    pendingAction: {
      findMany: vi.fn(),
    },
    reminder: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    // System cost reads in GET /api/insights
    usageEvent: { findMany: vi.fn(async () => []) },
    habitLog: { findMany: vi.fn(async () => []) },
    agentMessage: { findMany: vi.fn(async () => []) },
    checkIn: { findMany: vi.fn(async () => []) },
  },
  mockRequireAuth: vi.fn(),
  mockPostSlackMessage: vi.fn(),
  mockRunScheduler: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

vi.mock("@/lib/slack/client", () => ({
  isSlackConfigured: () => true,
  postSlackMessage: mockPostSlackMessage,
}));

vi.mock("@/lib/services/scheduler", () => ({
  computeSevenDayConsistency: () => 100,
  runScheduler: mockRunScheduler,
}));

import { Route as CronRoute } from "@/routes/api/cron/$job";
import { Route as AccountsByIdRoute } from "@/routes/api/finance/accounts/$id";
import { Route as AccountsIndexRoute } from "@/routes/api/finance/accounts/index";
import { Route as SafeToSpendRoute } from "@/routes/api/finance/safe-to-spend";
import { Route as TransactionsRoute } from "@/routes/api/finance/transactions/index";
import { Route as InsightsRoute } from "@/routes/api/insights";
import { Route as PreferencesRoute } from "@/routes/api/preferences";
import { Route as ProjectByIdRoute } from "@/routes/api/projects/$id";
import { Route as StatsRoute } from "@/routes/api/stats";

type HandlerFn<TArgs = { request: Request }> = (ctx: TArgs) => Promise<Response>;

function getHandler<TArgs = { request: Request }>(
  route: { options: { server?: unknown } },
  method: "GET" | "POST" | "PATCH" | "DELETE",
): HandlerFn<TArgs> {
  const server = route.options.server as
    | { handlers?: Record<string, HandlerFn<TArgs>> }
    | undefined;
  const handler = server?.handlers?.[method];
  if (!handler) throw new Error(`Missing ${method} handler`);
  return handler;
}

describe("Finance routes read FinanceTransaction and timezone month bounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
    mockDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({ currency: "VND", timezone: "Asia/Ho_Chi_Minh" }),
    });
  });

  it("GET /api/stats computes week.income and week.expense from FinanceTransaction only", async () => {
    mockDb.item.count.mockResolvedValue(2);
    mockDb.item.findMany.mockImplementation(
      async ({ where }: { where?: { type?: string } } = {}) => {
        if (where?.type === "finance") {
          throw new Error("Stats must not read Item(type='finance')");
        }
        return [];
      },
    );
    mockDb.project.count.mockResolvedValue(1);
    mockDb.review.findMany.mockResolvedValue([]);
    mockDb.item.groupBy.mockResolvedValue([]);
    mockDb.domain.findMany.mockResolvedValue([]);
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([
      { kind: "income", amount: 12_000_000 },
      { kind: "expense", amount: 450_000 },
      { kind: "expense", amount: 50_000 },
    ]);

    const GET = getHandler(StatsRoute, "GET");
    const res = await GET({ request: new Request("http://localhost/api/stats") });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.week).toEqual({ income: 12_000_000, expense: 500_000 });
    expect(Object.keys(body).sort()).toEqual([
      "activeProjects",
      "byDomain",
      "byType",
      "completedToday",
      "habitStats",
      "inboxCount",
      "lastReview",
      "reviewCount",
      "tasksOverdue",
      "tasksToday",
      "tasksWeek",
      "week",
    ]);
    expect(mockDb.financeTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          kind: { in: ["income", "expense"] },
          occurredAt: expect.objectContaining({
            gte: expect.any(Date),
            lte: expect.any(Date),
          }),
        }),
        select: { kind: true, amount: true },
      }),
    );
  });

  it("GET /api/stats returns habit momentum7d over the last 7 local days in the user timezone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-07-01T18:00Z is 2026-07-02 01:00 in Asia/Ho_Chi_Minh
    vi.setSystemTime(new Date("2026-07-01T18:00:00.000Z"));
    try {
      mockDb.item.count.mockResolvedValue(0);
      mockDb.item.findMany.mockImplementation(
        async ({ where }: { where?: { type?: string } } = {}) =>
          where?.type === "habit"
            ? [
                {
                  id: "hab-1",
                  title: "Read",
                  metadata: JSON.stringify({ target: 10, unit: "pages", minLabel: "1 page" }),
                  habitLogs: [
                    { date: new Date("2026-07-02T00:00:00.000Z"), level: "minimum" },
                    { date: new Date("2026-06-26T00:00:00.000Z"), level: "normal" },
                  ],
                },
              ]
            : [],
      );
      mockDb.project.count.mockResolvedValue(0);
      mockDb.review.findMany.mockResolvedValue([]);
      mockDb.item.groupBy.mockResolvedValue([]);
      mockDb.domain.findMany.mockResolvedValue([]);
      mockDb.financeTransaction.findMany.mockResolvedValue([]);

      const GET = getHandler(StatsRoute, "GET");
      const res = await GET({ request: new Request("http://localhost/api/stats") });
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.habitStats).toEqual([
        {
          id: "hab-1",
          title: "Read",
          target: 10,
          unit: "pages",
          minLabel: "1 page",
          momentum7d: ["normal", null, null, null, null, null, "minimum"],
        },
      ]);
      expect(mockDb.item.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { type: "habit", status: "active" },
          include: {
            habitLogs: {
              where: { date: { gte: new Date("2026-06-26T00:00:00.000Z") } },
              select: { date: true, level: true },
            },
          },
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("GET /api/projects/:id computes stats.income/expense/net from FinanceTransaction and ignores Item(type='finance') income/expense", async () => {
    mockDb.project.findUnique.mockResolvedValueOnce({
      id: "proj-1",
      name: "Home Reno",
      color: "#10b981",
      icon: "Home",
      progress: 40,
      domain: { key: "life", name: "Life" },
    });
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "task-1",
        type: "task",
        title: "Paint wall",
        status: "done",
        metadata: null,
        tags: [],
        domain: null,
      },
      {
        id: "legacy-fin-item",
        type: "finance",
        title: "Legacy income item",
        status: "active",
        metadata: JSON.stringify({ kind: "income", amount: 99_000_000 }),
        tags: [],
        domain: null,
      },
    ]);
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([
      { kind: "income", amount: 5_000_000 },
      { kind: "expense", amount: 1_250_000 },
    ]);

    const GET = getHandler<{ request: Request; params: { id: string } }>(ProjectByIdRoute, "GET");
    const res = await GET({
      request: new Request("http://localhost/api/projects/proj-1"),
      params: { id: "proj-1" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.stats).toEqual({
      total: 2,
      tasksDone: 1,
      tasksActive: 0,
      income: 5_000_000,
      expense: 1_250_000,
      net: 3_750_000,
    });
    expect(body.byType.finance).toHaveLength(1);
    expect(body.items).toHaveLength(2);
    expect(mockDb.financeTransaction.findMany).toHaveBeenCalledWith({
      where: { projectId: "proj-1", kind: { in: ["income", "expense"] } },
      select: { kind: true, amount: true },
    });
  });

  it("GET /api/insights maps finance from getMonthlyFinanceSummary and ignores legacy Item(type='finance') income/expense", async () => {
    vi.useFakeTimers();
    try {
      // 2026-11-30T17:30:00.000Z = 00:30 Dec 1 in Asia/Ho_Chi_Minh
      vi.setSystemTime(new Date("2026-11-30T17:30:00.000Z"));

      mockDb.review.findMany.mockResolvedValueOnce([]);
      mockDb.item.findMany.mockImplementation(
        async ({ where }: { where?: { type?: string; status?: unknown } } = {}) => {
          if (where?.type === "finance") {
            return [
              {
                id: "legacy-income",
                type: "finance",
                title: "Legacy bonus",
                status: "active",
                startDate: null,
                dueDate: null,
                metadata: JSON.stringify({ kind: "income", amount: 88_000_000 }),
              },
              {
                id: "sub-1",
                type: "finance",
                title: "Internet",
                status: "active",
                startDate: null,
                dueDate: null,
                metadata: JSON.stringify({
                  kind: "subscription",
                  amount: 300_000,
                  recurring: "monthly",
                }),
              },
              {
                id: "goal-1",
                type: "finance",
                title: "Emergency",
                status: "active",
                startDate: null,
                dueDate: null,
                metadata: JSON.stringify({
                  kind: "goal",
                  target: 10_000_000,
                  current: 4_000_000,
                }),
              },
            ];
          }
          return [];
        },
      );
      mockDb.project.findMany.mockResolvedValueOnce([]);
      mockDb.financeTransaction.findMany.mockResolvedValueOnce([
        {
          id: "tx-1",
          kind: "income",
          amount: 20_000_000,
          currency: "VND",
          category: "Salary",
          occurredAt: new Date("2026-11-30T17:30:00.000Z"),
        },
        {
          id: "tx-2",
          kind: "expense",
          amount: 2_500_000,
          currency: "VND",
          category: "Food",
          occurredAt: new Date("2026-11-30T18:00:00.000Z"),
        },
      ]);
      mockDb.financeBudget.findMany.mockResolvedValueOnce([]);
      mockDb.financeAccount.findMany.mockResolvedValueOnce([]);

      const GET = getHandler(InsightsRoute, "GET");
      const res = await GET({ request: new Request("http://localhost/api/insights") });
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.finance).toEqual({
        income: 20_000_000,
        expenses: 2_500_000,
        net: 17_500_000,
        subscriptions: 300_000,
        savingsGoals: [{ title: "Emergency", target: 10_000_000, current: 4_000_000 }],
      });
      expect(mockDb.financeTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            occurredAt: {
              gte: new Date("2026-11-30T17:00:00.000Z"),
              lt: new Date("2026-12-31T17:00:00.000Z"),
            },
          },
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("GET /api/finance/transactions?month=2026-12 queries [start, nextMonthStart) in user's timezone", async () => {
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([]);

    const GET = getHandler(TransactionsRoute, "GET");
    const res = await GET({
      request: new Request("http://localhost/api/finance/transactions?month=2026-12"),
    });
    expect(res.status).toBe(200);
    expect(mockDb.financeTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          occurredAt: {
            gte: new Date("2026-11-30T17:00:00.000Z"),
            lt: new Date("2026-12-31T17:00:00.000Z"),
          },
        },
      }),
    );
  });

  it("GET /api/cron/morning aggregates month expenses using timezone [start, nextMonthStart)", async () => {
    const prevCronSecret = process.env.CRON_SECRET;
    vi.useFakeTimers();
    try {
      process.env.CRON_SECRET = "test-cron-secret";
      vi.setSystemTime(new Date("2026-11-30T17:30:00.000Z"));

      mockDb.setting.findUnique.mockResolvedValueOnce({
        id: "prefs-user-1",
        value: JSON.stringify({
          currency: "VND",
          timezone: "Asia/Ho_Chi_Minh",
          notifications: { quietHours: null },
        }),
      });
      mockDb.notificationLog.create.mockResolvedValue({ id: "notif-1" });
      mockRunScheduler.mockResolvedValueOnce({ summary: "ok" });
      mockDb.item.findMany.mockResolvedValue([]);
      mockDb.financeTransaction.aggregate.mockResolvedValueOnce({ _sum: { amount: 250_000 } });
      mockDb.pendingAction.findMany.mockResolvedValueOnce([]);
      mockDb.reminder.findMany.mockResolvedValueOnce([]);
      mockPostSlackMessage.mockResolvedValueOnce({ ok: true });

      const GET = getHandler<{ request: Request; params: { job: string } }>(CronRoute, "GET");
      const res = await GET({
        request: new Request("http://localhost/api/cron/morning", {
          headers: { Authorization: "Bearer test-cron-secret" },
        }),
        params: { job: "morning" },
      });
      expect(res.status).toBe(200);
      expect(mockDb.financeTransaction.aggregate).toHaveBeenCalledWith({
        where: {
          kind: "expense",
          occurredAt: {
            gte: new Date("2026-11-30T17:00:00.000Z"),
            lt: new Date("2026-12-31T17:00:00.000Z"),
          },
        },
        _sum: { amount: true },
      });
    } finally {
      vi.useRealTimers();
      if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCronSecret;
    }
  });

  it("handles GET, POST, PATCH (balanceAsOf only on balance), and DELETE for /api/finance/accounts", async () => {
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    const initialAsOf = new Date("2026-12-10T08:00:00.000Z");
    const baseAccount = {
      id: "acc-1",
      name: "VCB",
      type: "bank",
      balance: 9_000_000,
      currency: "VND",
      balanceAsOf: initialAsOf,
      createdAt,
      updatedAt: initialAsOf,
    };

    mockDb.financeAccount.findMany.mockResolvedValueOnce([baseAccount]);
    const listRes = await getHandler(
      AccountsIndexRoute,
      "GET",
    )({
      request: new Request("http://localhost/api/finance/accounts"),
    });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.accounts).toHaveLength(1);
    expect(listBody.accounts[0]).toMatchObject({
      id: "acc-1",
      name: "VCB",
      type: "bank",
      balance: 9_000_000,
      currency: "VND",
      balanceAsOf: initialAsOf.toISOString(),
    });

    mockDb.financeAccount.create.mockResolvedValueOnce(baseAccount);
    const createRes = await getHandler(
      AccountsIndexRoute,
      "POST",
    )({
      request: new Request("http://localhost/api/finance/accounts", {
        method: "POST",
        body: JSON.stringify({ name: "VCB", type: "bank", balance: 9_000_000, currency: "VND" }),
      }),
    });
    expect(createRes.status).toBe(200);
    const createBody = await createRes.json();
    expect(createBody.account.balanceAsOf).toBe(initialAsOf.toISOString());

    // Rename keeps balanceAsOf unchanged
    mockDb.financeAccount.findUnique.mockResolvedValueOnce(baseAccount);
    mockDb.financeAccount.update.mockImplementationOnce(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...baseAccount,
        ...data,
      }),
    );
    const renameRes = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "PATCH",
    )({
      request: new Request("http://localhost/api/finance/accounts/acc-1", {
        method: "PATCH",
        body: JSON.stringify({ name: "VCB Salary" }),
      }),
      params: { id: "acc-1" },
    });
    expect(renameRes.status).toBe(200);
    const renameCall = mockDb.financeAccount.update.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(renameCall.data).toEqual({ name: "VCB Salary" });
    expect("balanceAsOf" in renameCall.data).toBe(false);
    const renameBody = await renameRes.json();
    expect(renameBody.account.balanceAsOf).toBe(initialAsOf.toISOString());

    // Balance update advances balanceAsOf
    mockDb.financeAccount.findUnique.mockResolvedValueOnce(baseAccount);
    mockDb.financeAccount.update.mockImplementationOnce(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...baseAccount,
        ...data,
      }),
    );
    const balanceRes = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "PATCH",
    )({
      request: new Request("http://localhost/api/finance/accounts/acc-1", {
        method: "PATCH",
        body: JSON.stringify({ balance: 10_500_000 }),
      }),
      params: { id: "acc-1" },
    });
    expect(balanceRes.status).toBe(200);
    const balanceCall = mockDb.financeAccount.update.mock.calls[1]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(balanceCall.data.balance).toBe(10_500_000);
    expect(balanceCall.data.balanceAsOf).toBeInstanceOf(Date);

    // Empty body -> 400; missing account -> 404
    mockDb.financeAccount.findUnique.mockResolvedValueOnce(baseAccount);
    const emptyPatch = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "PATCH",
    )({
      request: new Request("http://localhost/api/finance/accounts/acc-1", {
        method: "PATCH",
        body: JSON.stringify({}),
      }),
      params: { id: "acc-1" },
    });
    expect(emptyPatch.status).toBe(400);

    mockDb.financeAccount.findUnique.mockResolvedValueOnce(null);
    const missingPatch = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "PATCH",
    )({
      request: new Request("http://localhost/api/finance/accounts/missing", {
        method: "PATCH",
        body: JSON.stringify({ name: "X" }),
      }),
      params: { id: "missing" },
    });
    expect(missingPatch.status).toBe(404);

    // DELETE: 404 when missing, 200 when present
    mockDb.financeAccount.findUnique.mockResolvedValueOnce(null);
    const missingDel = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "DELETE",
    )({
      request: new Request("http://localhost/api/finance/accounts/missing", { method: "DELETE" }),
      params: { id: "missing" },
    });
    expect(missingDel.status).toBe(404);

    mockDb.financeAccount.findUnique.mockResolvedValueOnce(baseAccount);
    mockDb.financeAccount.delete.mockResolvedValueOnce(baseAccount);
    const okDel = await getHandler<{ request: Request; params: { id: string } }>(
      AccountsByIdRoute,
      "DELETE",
    )({
      request: new Request("http://localhost/api/finance/accounts/acc-1", { method: "DELETE" }),
      params: { id: "acc-1" },
    });
    expect(okDel.status).toBe(200);
    expect(await okDel.json()).toEqual({ ok: true });
  });

  it("validates auth and ?purchase on GET /api/finance/safe-to-spend and returns computed result", async () => {
    const GET = getHandler(SafeToSpendRoute, "GET");

    mockRequireAuth.mockResolvedValueOnce(null);
    const unauthRes = await GET({
      request: new Request("http://localhost/api/finance/safe-to-spend"),
    });
    expect(unauthRes.status).toBe(401);

    for (const badPurchase of ["", "abc", "0", "-5000"]) {
      const badRes = await GET({
        request: new Request(
          `http://localhost/api/finance/safe-to-spend?purchase=${encodeURIComponent(badPurchase)}`,
        ),
      });
      expect(badRes.status).toBe(400);
    }

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T03:00:00.000Z"));
      mockDb.setting.findUnique.mockResolvedValueOnce({
        id: "prefs-user-1",
        value: JSON.stringify({
          currency: "VND",
          timezone: "Asia/Ho_Chi_Minh",
          paydayDayOfMonth: 25,
          essentialsPerDay: 100_000,
          minimumBuffer: 2_000_000,
        }),
      });
      mockDb.financeAccount.findMany.mockResolvedValueOnce([
        {
          id: "acc-1",
          name: "VCB",
          type: "bank",
          balance: 9_000_000,
          currency: "VND",
          balanceAsOf: new Date("2026-12-14T10:00:00.000Z"),
        },
        {
          id: "acc-2",
          name: "Visa",
          type: "credit",
          balance: 1_000_000,
          currency: "VND",
          balanceAsOf: new Date("2026-12-14T10:00:00.000Z"),
        },
      ]);
      mockDb.financeTransaction.findMany.mockResolvedValueOnce([
        {
          kind: "saving",
          amount: 1_000_000,
          currency: "VND",
          occurredAt: new Date("2026-12-14T12:00:00.000Z"),
        },
      ]);
      mockDb.item.findMany.mockResolvedValueOnce([]);

      const okRes = await GET({
        request: new Request("http://localhost/api/finance/safe-to-spend?purchase=500000"),
      });
      expect(okRes.status).toBe(200);
      const body = await okRes.json();
      expect(body.status).toBe("ok");
      expect(body.safeToSpend).toBe(4_000_000);
      expect(body.purchaseAmount).toBe(500_000);
      expect(body.afterPurchase).toBe(3_500_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps PATCH /api/preferences idempotent and preserves aiProvider, currency, and encrypted aiApiKey", async () => {
    let storedSetting = JSON.stringify({
      aiEnabled: true,
      aiSmartInbox: true,
      aiProvider: "openai",
      aiApiKey: "enc:secret-key-blob",
      aiBaseUrl: "",
      aiModel: "gpt-4o-mini",
      qrLoginEnabled: true,
      notificationsEnabled: false,
      currency: "USD",
      timezone: "America/New_York",
    });

    mockDb.setting.findUnique.mockImplementation(async () => ({
      id: "prefs-user-1",
      value: storedSetting,
    }));
    mockDb.setting.upsert.mockImplementation(async ({ update }: { update: { value: string } }) => {
      storedSetting = update.value;
      return { id: "prefs-user-1", value: storedSetting };
    });

    const PATCH = getHandler(PreferencesRoute, "PATCH");
    const payload = {
      paydayDayOfMonth: 25,
      essentialsPerDay: 100_000,
      minimumBuffer: 2_000_000,
    };

    const firstRes = await PATCH({
      request: new Request("http://localhost/api/preferences", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    });
    expect(firstRes.status).toBe(200);
    const afterFirst = storedSetting;

    const secondRes = await PATCH({
      request: new Request("http://localhost/api/preferences", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    });
    expect(secondRes.status).toBe(200);
    expect(storedSetting).toBe(afterFirst);

    const parsedStored = JSON.parse(storedSetting) as Record<string, unknown>;
    expect(parsedStored.aiProvider).toBe("openai");
    expect(parsedStored.currency).toBe("USD");
    expect(parsedStored.aiApiKey).toBe("enc:secret-key-blob");
    expect(parsedStored.paydayDayOfMonth).toBe(25);
    expect(parsedStored.essentialsPerDay).toBe(100_000);
    expect(parsedStored.minimumBuffer).toBe(2_000_000);
  });
});
