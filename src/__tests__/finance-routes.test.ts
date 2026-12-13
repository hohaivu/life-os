import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockRequireAuth, mockPostSlackMessage, mockRunScheduler } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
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
    },
    notificationLog: {
      create: vi.fn(),
    },
    pendingAction: {
      findMany: vi.fn(),
    },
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
import { Route as TransactionsRoute } from "@/routes/api/finance/transactions/index";
import { Route as InsightsRoute } from "@/routes/api/insights";
import { Route as ProjectByIdRoute } from "@/routes/api/projects/$id";
import { Route as StatsRoute } from "@/routes/api/stats";

type HandlerFn<TArgs = { request: Request }> = (ctx: TArgs) => Promise<Response>;

function getHandler<TArgs = { request: Request }>(
  route: { options: { server?: unknown } },
  method: "GET" | "POST",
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

      mockDb.notificationLog.create.mockResolvedValueOnce({ id: "notif-1" });
      mockRunScheduler.mockResolvedValueOnce({ summary: "ok" });
      mockDb.item.findMany.mockResolvedValue([]);
      mockDb.financeTransaction.aggregate.mockResolvedValueOnce({ _sum: { amount: 250_000 } });
      mockDb.pendingAction.findMany.mockResolvedValueOnce([]);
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
});
