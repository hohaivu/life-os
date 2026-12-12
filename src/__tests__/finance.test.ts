import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { normalizeMonthlyEquivalent } from "@/lib/finance-commitments";
import { classifyFinanceItems, computeMonthlySummary, getMonthRange } from "@/lib/services/finance";

describe("monthly VND finance service", () => {
  it("normalizes recurring rules to monthly equivalents", () => {
    expect(normalizeMonthlyEquivalent(50_000, "daily")).toBe(1_500_000);
    expect(normalizeMonthlyEquivalent(100_000, "weekly")).toBe(433_000);
    expect(normalizeMonthlyEquivalent(200_000, "monthly")).toBe(200_000);
    expect(normalizeMonthlyEquivalent(2_400_000, "yearly")).toBe(200_000);
    expect(normalizeMonthlyEquivalent(500_000, "one-time")).toBe(0);
    expect(normalizeMonthlyEquivalent(500_000, null)).toBe(0);
  });

  it("computes UTC month boundaries cleanly for YYYY-MM", () => {
    const feb = getMonthRange("2025-02");
    expect(feb.month).toBe("2025-02");
    expect(feb.start.toISOString()).toBe("2025-02-01T00:00:00.000Z");
    expect(feb.end.toISOString()).toBe("2025-02-28T23:59:59.999Z");

    const dec = getMonthRange("2026-12");
    expect(dec.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(dec.end.toISOString()).toBe("2026-12-31T23:59:59.999Z");
  });

  it("isolates transactions strictly to the requested month", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [
        {
          id: "tx-nov",
          kind: "expense",
          amount: 1_000_000,
          currency: "VND",
          category: "Food",
          note: "November dinner",
          occurredAt: new Date("2026-11-30T23:59:59.999Z"),
          recurringRule: "monthly",
        },
        {
          id: "tx-dec-1",
          kind: "income",
          amount: 25_000_000,
          currency: "VND",
          category: "Salary",
          note: "December Salary",
          occurredAt: new Date("2026-12-01T00:00:00.000Z"),
          recurringRule: "monthly",
        },
        {
          id: "tx-dec-2",
          kind: "expense",
          amount: 3_500_000,
          currency: "VND",
          category: "Food",
          note: "Groceries",
          occurredAt: new Date("2026-12-15T12:00:00.000Z"),
          recurringRule: "one-time",
        },
        {
          id: "tx-dec-3",
          kind: "saving",
          amount: 5_000_000,
          currency: "VND",
          category: "Emergency",
          note: "Monthly saving",
          occurredAt: new Date("2026-12-20T09:00:00.000Z"),
        },
        {
          id: "tx-jan",
          kind: "expense",
          amount: 2_000_000,
          currency: "VND",
          category: "Food",
          note: "January brunch",
          occurredAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      ],
      budgets: [],
      financeItems: [],
      accounts: [],
    });

    expect(summary.month).toBe("2026-12");
    expect(summary.transactions.map((t) => t.id)).toEqual(["tx-dec-1", "tx-dec-2", "tx-dec-3"]);
    expect(summary.totals).toEqual({
      income: 25_000_000,
      expense: 3_500_000,
      saving: 5_000_000,
      net: 21_500_000,
      fixedMonthly: 0,
    });
  });

  it("builds persistent subscriptions from active finance Items across every month and keeps recurring transactions in transactions only", () => {
    const transactions = [
      {
        id: "tx-recurring-nov",
        kind: "expense",
        amount: 150_000,
        currency: "VND",
        category: "Coffee",
        note: "Recurring coffee",
        occurredAt: "2026-12-06T00:00:00.000Z",
        recurringRule: "monthly",
      },
      {
        id: "tx-income",
        kind: "income",
        amount: 30_000_000,
        category: "Salary",
        note: "Monthly salary",
        occurredAt: "2026-12-05T00:00:00.000Z",
        recurringRule: "monthly",
      },
    ];
    const financeItems = [
      {
        id: "sub-netflix",
        type: "finance",
        title: "Netflix",
        status: "active",
        dueDate: new Date("2026-12-15T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 260_000,
          currency: "VND",
          recurring: "monthly",
          category: "Giải trí",
        }),
      },
      {
        id: "sub-legacy-spotify",
        type: "finance",
        title: "Spotify",
        status: "active",
        dueDate: new Date("2026-12-20T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "expense",
          amount: 1_200_000,
          recurring: "yearly",
          subscription: true,
        }),
      },
      {
        id: "sub-archived",
        type: "finance",
        title: "Old Gym",
        status: "archived",
        dueDate: new Date("2026-12-01T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 500_000,
          recurring: "monthly",
          category: "Sức khỏe",
        }),
      },
      {
        id: "sub-done",
        type: "finance",
        title: "Cancelled SaaS",
        status: "done",
        dueDate: null,
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 300_000,
          recurring: "monthly",
        }),
      },
      {
        id: "one-time-legacy",
        type: "finance",
        title: "One-time purchase",
        status: "active",
        metadata: JSON.stringify({
          kind: "expense",
          amount: 400_000,
          recurring: "one-time",
          subscription: true,
        }),
      },
    ];

    const decSummary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions,
      budgets: [],
      financeItems,
      accounts: [],
    });
    const novSummary = computeMonthlySummary({
      month: "2026-11",
      currency: "VND",
      transactions,
      budgets: [],
      financeItems,
      accounts: [],
    });

    const expectedSubscriptions = [
      {
        id: "sub-netflix",
        title: "Netflix",
        category: "Giải trí",
        amount: 260_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 260_000,
        dueDate: "2026-12-15T00:00:00.000Z",
      },
      {
        id: "sub-legacy-spotify",
        title: "Spotify",
        category: "Hóa đơn",
        amount: 1_200_000,
        currency: "VND",
        recurringRule: "yearly",
        monthlyEquivalent: 100_000,
        dueDate: "2026-12-20T00:00:00.000Z",
      },
    ];

    expect(decSummary.subscriptions).toEqual(expectedSubscriptions);
    expect(novSummary.subscriptions).toEqual(expectedSubscriptions);
    expect(decSummary.transactions.map((t) => t.id)).toEqual(["tx-recurring-nov", "tx-income"]);
    expect(decSummary.totals.fixedMonthly).toBe(360_000);
  });

  it("includes active installments, excludes archived/done items, and computes totals.fixedMonthly", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [
        {
          id: "tx-exp",
          kind: "expense",
          amount: 1_000_000,
          category: "Food",
          occurredAt: "2026-12-03T10:00:00.000Z",
        },
      ],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "sub-icloud",
          type: "finance",
          title: "iCloud",
          status: "active",
          dueDate: new Date("2026-12-25T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "subscription",
            amount: 19_000,
            currency: "VND",
            recurring: "monthly",
            category: "Cloud",
          }),
        },
        {
          id: "inst-macbook",
          type: "finance",
          title: "MacBook Pro",
          status: "active",
          startDate: new Date("2026-09-10T00:00:00.000Z"),
          dueDate: new Date("2026-12-10T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "installment",
            total: 36_000_000,
            months: 12,
            amount: 3_000_000,
            currency: "VND",
            provider: "Techcombank",
            paidCount: 3,
          }),
        },
        {
          id: "inst-done",
          type: "finance",
          title: "Old Phone",
          status: "done",
          startDate: new Date("2026-01-01T00:00:00.000Z"),
          dueDate: null,
          metadata: JSON.stringify({
            kind: "installment",
            total: 12_000_000,
            months: 6,
            amount: 2_000_000,
            currency: "VND",
            paidCount: 6,
          }),
        },
        {
          id: "inst-archived",
          type: "finance",
          title: "Cancelled Bike",
          status: "archived",
          startDate: new Date("2026-06-01T00:00:00.000Z"),
          dueDate: new Date("2026-07-01T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "installment",
            total: 10_000_000,
            months: 10,
            amount: 1_000_000,
            currency: "VND",
            paidCount: 1,
          }),
        },
      ],
    });

    expect(summary.installments).toEqual([
      {
        id: "inst-macbook",
        title: "MacBook Pro",
        provider: "Techcombank",
        total: 36_000_000,
        months: 12,
        paidCount: 3,
        remainingCount: 9,
        monthlyAmount: 3_000_000,
        remainingAmount: 27_000_000,
        currency: "VND",
        startDate: "2026-09-10T00:00:00.000Z",
        dueDate: "2026-12-10T00:00:00.000Z",
      },
    ]);
    expect(summary.totals).toEqual({
      income: 0,
      expense: 1_000_000,
      saving: 0,
      net: -1_000_000,
      fixedMonthly: 3_019_000,
    });
  });

  it("computes budget spent, remaining, and percent for the matching month", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [
        {
          id: "tx-1",
          kind: "expense",
          amount: 1_500_000,
          category: "Food",
          occurredAt: "2026-12-02T10:00:00.000Z",
        },
        {
          id: "tx-2",
          kind: "expense",
          amount: 500_000,
          category: "food",
          occurredAt: "2026-12-04T10:00:00.000Z",
        },
        {
          id: "tx-3",
          kind: "expense",
          amount: 1_200_000,
          category: "Transport",
          occurredAt: "2026-12-10T10:00:00.000Z",
        },
        {
          id: "tx-income-food",
          kind: "income",
          amount: 500_000,
          category: "Food",
          occurredAt: "2026-12-11T10:00:00.000Z",
        },
      ],
      budgets: [
        { id: "b-1", month: "2026-12", category: "Food", limitAmount: 4_000_000 },
        { id: "b-2", month: "2026-12", category: "Transport", limitAmount: 1_000_000 },
        { id: "b-3", month: "2026-12", category: "ZeroCap", limitAmount: 0 },
        { id: "b-old", month: "2026-11", category: "Food", limitAmount: 3_000_000 },
      ],
      financeItems: [],
      accounts: [],
    });

    expect(summary.budgets).toEqual([
      {
        id: "b-1",
        category: "Food",
        limitAmount: 4_000_000,
        spent: 2_000_000,
        remaining: 2_000_000,
        percent: 50,
      },
      {
        id: "b-2",
        category: "Transport",
        limitAmount: 1_000_000,
        spent: 1_200_000,
        remaining: -200_000,
        percent: 120,
      },
      {
        id: "b-3",
        category: "ZeroCap",
        limitAmount: 0,
        spent: 0,
        remaining: 0,
        percent: 0,
      },
    ]);
  });

  it("parses savings goal items from finance items with metadata.kind === 'goal'", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [{ id: "acc-1", name: "VCB", type: "bank", balance: "12500000", currency: "VND" }],
      financeItems: [
        {
          id: "goal-1",
          type: "finance",
          title: "Emergency Fund",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 100_000_000, current: 35_000_000 }),
        },
        {
          id: "goal-2",
          type: "finance",
          title: "Laptop Fund",
          status: "active",
          metadata: { kind: "goal", amount: 2_000, current: 800, currency: "USD" },
        },
        {
          id: "non-goal",
          type: "finance",
          title: "Rent",
          status: "active",
          metadata: JSON.stringify({ kind: "expense", amount: 5_000_000 }),
        },
        {
          id: "archived-goal",
          type: "finance",
          title: "Old Goal",
          status: "archived",
          metadata: JSON.stringify({ kind: "goal", target: 10_000_000, current: 10_000_000 }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      {
        id: "goal-1",
        title: "Emergency Fund",
        target: 100_000_000,
        current: 35_000_000,
        currency: "VND",
      },
      {
        id: "goal-2",
        title: "Laptop Fund",
        target: 2_000,
        current: 800,
        currency: "USD",
      },
    ]);
    expect(summary.accounts[0]?.balance).toBe(12_500_000);
  });

  it("preserves base savings-goal currency strings verbatim while normalizing commitment currencies", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "goal-spaced",
          type: "finance",
          title: "Travel",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 1_000,
            current: 200,
            currency: " USD ",
          }),
        },
        {
          id: "goal-whitespace-only",
          type: "finance",
          title: "Buffer",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 500_000,
            current: 100_000,
            currency: "   ",
          }),
        },
        {
          id: "goal-empty",
          type: "finance",
          title: "Fallback",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 500_000, current: 0, currency: "" }),
        },
        {
          id: "sub-spaced",
          type: "finance",
          title: "Cloud",
          status: "active",
          metadata: JSON.stringify({
            kind: "subscription",
            amount: 10,
            recurring: "monthly",
            currency: " USD ",
          }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      { id: "goal-spaced", title: "Travel", target: 1_000, current: 200, currency: " USD " },
      {
        id: "goal-whitespace-only",
        title: "Buffer",
        target: 500_000,
        current: 100_000,
        currency: "   ",
      },
      { id: "goal-empty", title: "Fallback", target: 500_000, current: 0, currency: "VND" },
    ]);
    expect(summary.subscriptions[0]?.currency).toBe("USD");
  });

  it("keeps active savings goals with legacy subscription flags in savingsGoals as on main", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "goal-legacy-sub",
          type: "finance",
          title: "Vacation",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 300,
            current: 50,
            subscription: true,
            recurring: "monthly",
          }),
        },
        {
          id: "goal-regular",
          type: "finance",
          title: "Reserve",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 1_000, current: 200 }),
        },
        {
          id: "goal-archived-sub",
          type: "finance",
          title: "Old Vacation",
          status: "archived",
          metadata: JSON.stringify({
            kind: "goal",
            target: 500,
            current: 100,
            subscription: true,
            recurring: "monthly",
          }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      { id: "goal-legacy-sub", title: "Vacation", target: 300, current: 50, currency: "VND" },
      { id: "goal-regular", title: "Reserve", target: 1_000, current: 200, currency: "VND" },
    ]);
    expect(summary.subscriptions.map((s) => s.id)).toEqual(["goal-legacy-sub"]);
  });

  it("parses and summarizes Postgres json_build_object backfilled subscription metadata", () => {
    const monthlyDueDate = new Date("2026-11-15T08:00:00.000Z");
    const yearlyDueDate = new Date("2026-10-05T00:00:00.000Z");

    const monthlyItem = {
      id: "legacysub_tx1",
      type: "finance",
      title: "iCloud+",
      status: "active",
      dueDate: monthlyDueDate,
      metadata:
        '{"kind" : "subscription", "amount" : 199000.00, "currency" : "VND", "recurring" : "monthly", "category" : "Hóa đơn", "legacyTransactionId" : "tx1"}',
    };
    const yearlyItem = {
      id: "legacysub_tx2",
      type: "finance",
      title: "Domain Renewal",
      status: "active",
      dueDate: yearlyDueDate,
      metadata:
        '{"kind" : "subscription", "amount" : 119.88, "currency" : "USD", "recurring" : "yearly", "category" : "Cloud", "legacyTransactionId" : "tx2"}',
    };

    const classified = classifyFinanceItems([monthlyItem], "VND");
    expect(classified.subscriptions).toEqual([
      {
        id: "legacysub_tx1",
        title: "iCloud+",
        category: "Hóa đơn",
        amount: 199_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 199_000,
        dueDate: "2026-11-15T08:00:00.000Z",
      },
    ]);
    expect(classified.installments).toEqual([]);
    expect(classified.savingsGoals).toEqual([]);

    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      financeItems: [monthlyItem, yearlyItem],
      accounts: [],
    });

    expect(summary.subscriptions).toEqual([
      {
        id: "legacysub_tx1",
        title: "iCloud+",
        category: "Hóa đơn",
        amount: 199_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 199_000,
        dueDate: "2026-11-15T08:00:00.000Z",
      },
      {
        id: "legacysub_tx2",
        title: "Domain Renewal",
        category: "Cloud",
        amount: 119.88,
        currency: "USD",
        recurringRule: "yearly",
        monthlyEquivalent: 9.99,
        dueDate: "2026-10-05T00:00:00.000Z",
      },
    ]);
    expect(summary.totals.fixedMonthly).toBe(199_009.99);
  });

  it("matches top-level subscription metadata defensively in the backfill migration and classifyFinanceItems", () => {
    const migrationSql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "prisma/migrations/20261212000000_backfill_legacy_recurring_subscriptions/migration.sql",
      ),
      "utf8",
    );

    expect(migrationSql).not.toMatch(/\bmetadata\b[^\n]*(~|!~|\bI?LIKE\b)/i);
    expect(migrationSql).toContain("::jsonb");
    expect(migrationSql).toContain("EXCEPTION WHEN data_exception");
    expect(migrationSql).toContain("jsonb_typeof(parsed) <> 'object'");
    expect(migrationSql).toContain("parsed -> 'kind'");
    expect(migrationSql).toContain("parsed -> 'subscription'");
    expect(migrationSql).toContain("parsed -> 'recurring'");
    expect(migrationSql).toContain("<> 'one-time'");
    expect(migrationSql).toContain('ON CONFLICT ("id") DO NOTHING');

    const nestedKindGoal = {
      id: "goal-nested-kind",
      type: "finance",
      title: "Cloud",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        target: 500,
        extra: { kind: "subscription" },
      }),
    };
    const nestedLegacyGoal = {
      id: "goal-nested-legacy",
      type: "finance",
      title: "Music",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        extra: { subscription: true, recurring: "monthly" },
      }),
    };
    const stringSubscriptionFlag = {
      id: "non-bool-sub",
      type: "finance",
      title: "Storage",
      status: "active",
      metadata: JSON.stringify({
        subscription: "true",
        recurring: "monthly",
      }),
    };
    const malformedJsonItem = {
      id: "malformed-meta",
      type: "finance",
      title: "Broken",
      status: "active",
      metadata: "{not-json",
    };
    const arrayJsonItem = {
      id: "array-meta",
      type: "finance",
      title: "Array",
      status: "active",
      metadata: "[1, 2]",
    };
    const actualSubscription = {
      id: "existing-sub",
      type: "finance",
      title: "Cloud",
      status: "active",
      metadata: JSON.stringify({
        kind: "subscription",
        amount: 79_000,
        recurring: "monthly",
      }),
    };
    const actualLegacySubscription = {
      id: "existing-legacy-sub",
      type: "finance",
      title: "VPN",
      status: "active",
      metadata: JSON.stringify({
        kind: "expense",
        subscription: true,
        recurring: "monthly",
        amount: 15.99,
      }),
    };

    const classified = classifyFinanceItems(
      [
        nestedKindGoal,
        nestedLegacyGoal,
        stringSubscriptionFlag,
        malformedJsonItem,
        arrayJsonItem,
        actualSubscription,
        actualLegacySubscription,
      ],
      "VND",
    );
    expect(classified.subscriptions.map((s) => s.id)).toEqual([
      "existing-sub",
      "existing-legacy-sub",
    ]);
  });
});
