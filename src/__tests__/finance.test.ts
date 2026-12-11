import { describe, expect, it } from "vite-plus/test";
import {
  computeMonthlySummary,
  getMonthRange,
  normalizeMonthlyEquivalent,
} from "@/lib/services/finance";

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
      savingsGoalItems: [],
      accounts: [],
    });

    expect(summary.month).toBe("2026-12");
    expect(summary.transactions.map((t) => t.id)).toEqual(["tx-dec-1", "tx-dec-2", "tx-dec-3"]);
    expect(summary.totals).toEqual({
      income: 25_000_000,
      expense: 3_500_000,
      saving: 5_000_000,
      net: 21_500_000,
    });
  });

  it("includes only recurring expenses (never income or one-time) in subscriptions", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [
        {
          id: "sub-income",
          kind: "income",
          amount: 30_000_000,
          category: "Salary",
          note: "Monthly salary",
          occurredAt: "2026-12-05T00:00:00.000Z",
          recurringRule: "monthly",
        },
        {
          id: "sub-onetime",
          kind: "expense",
          amount: 150_000,
          category: "Coffee",
          note: "Cafe",
          occurredAt: "2026-12-06T00:00:00.000Z",
          recurringRule: "one-time",
        },
        {
          id: "sub-netflix",
          kind: "expense",
          amount: 260_000,
          category: "Entertainment",
          note: "Netflix",
          occurredAt: "2026-12-08T00:00:00.000Z",
          recurringRule: "monthly",
        },
        {
          id: "sub-icloud",
          kind: "expense",
          amount: 1_200_000,
          category: "Cloud",
          note: "Annual cloud plan",
          occurredAt: "2026-12-09T00:00:00.000Z",
          recurringRule: "yearly",
        },
      ],
      budgets: [],
      savingsGoalItems: [],
      accounts: [],
    });

    expect(summary.subscriptions).toEqual([
      {
        id: "sub-netflix",
        title: "Netflix",
        category: "Entertainment",
        amount: 260_000,
        recurringRule: "monthly",
        monthlyEquivalent: 260_000,
      },
      {
        id: "sub-icloud",
        title: "Annual cloud plan",
        category: "Cloud",
        amount: 1_200_000,
        recurringRule: "yearly",
        monthlyEquivalent: 100_000,
      },
    ]);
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
      savingsGoalItems: [],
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
      savingsGoalItems: [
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
});
