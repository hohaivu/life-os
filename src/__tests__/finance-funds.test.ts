import { describe, expect, it, vi } from "vite-plus/test";
import { computeFundCarryover, rollOverFinanceFunds } from "@/lib/services/finance-funds";

describe("computeFundCarryover", () => {
  it("carries limit + carryover − spent, negative when overspent, rounded to 2 decimals", () => {
    expect(
      computeFundCarryover({ limitAmount: 1_000_000, carryoverAmount: 0, spent: 300_000 }),
    ).toBe(700_000);
    expect(
      computeFundCarryover({ limitAmount: 1_000_000, carryoverAmount: 0, spent: 1_000_000 }),
    ).toBe(0);
    expect(computeFundCarryover({ limitAmount: 100, carryoverAmount: -50, spent: 120 })).toBe(-70);
    expect(
      computeFundCarryover({ limitAmount: "10.10", carryoverAmount: "0.20", spent: 0.1 }),
    ).toBe(10.2);
  });
});

type BudgetRow = {
  id: string;
  month: string;
  category: string;
  limitAmount: number;
  currency: string;
  envelopeType: string;
  carryoverAmount: number;
};

/** In-memory financeBudget honouring the unique (month, category) key like Postgres + skipDuplicates. */
function createPrisma(
  budgets: BudgetRow[],
  expenses: Array<{ amount: number; category: string; occurredAt: Date }>,
) {
  const prisma = {
    financeBudget: {
      findMany: vi.fn(
        async ({ where }: { where: { month: string; envelopeType: { not: string } } }) =>
          budgets.filter(
            (b) => b.month === where.month && b.envelopeType !== where.envelopeType.not,
          ),
      ),
      createMany: vi.fn(
        async ({ data }: { data: Omit<BudgetRow, "id">[]; skipDuplicates: boolean }) => {
          let count = 0;
          for (const row of data) {
            if (budgets.some((b) => b.month === row.month && b.category === row.category)) continue;
            budgets.push({ id: `new-${budgets.length}`, ...row });
            count++;
          }
          return { count };
        },
      ),
    },
    financeTransaction: {
      findMany: vi.fn(async ({ where }: { where: { occurredAt: { gte: Date; lt: Date } } }) =>
        expenses
          .filter((e) => e.occurredAt >= where.occurredAt.gte && e.occurredAt < where.occurredAt.lt)
          .map((e) => ({ kind: "expense", ...e })),
      ),
    },
  };
  return prisma;
}

const fund = (over: Partial<BudgetRow>): BudgetRow => ({
  id: "b",
  month: "2026-11",
  category: "Tết",
  limitAmount: 1_000_000,
  currency: "VND",
  envelopeType: "seasonal",
  carryoverAmount: 0,
  ...over,
});

describe("rollOverFinanceFunds", () => {
  it("rolls flexible/seasonal funds only, once, without touching last month's rows", async () => {
    const budgets = [
      fund({ id: "tet" }),
      fund({
        id: "flex",
        category: "Linh hoạt",
        envelopeType: "flexible",
        limitAmount: 200_000,
        carryoverAmount: -50_000,
      }),
      fund({ id: "food", category: "Food", envelopeType: "category" }),
    ];
    const prisma = createPrisma(budgets, [
      { amount: 300_000, category: " tết ", occurredAt: new Date("2026-11-20T03:00:00Z") },
      { amount: 400_000, category: "Linh hoạt", occurredAt: new Date("2026-11-21T03:00:00Z") },
      { amount: 99_000, category: "Food", occurredAt: new Date("2026-11-22T03:00:00Z") },
    ]);
    const now = new Date("2026-12-01T02:00:00Z");

    expect(await rollOverFinanceFunds(prisma as never, now, "Asia/Ho_Chi_Minh")).toBe(2);
    expect(await rollOverFinanceFunds(prisma as never, now, "Asia/Ho_Chi_Minh")).toBe(0);

    const december = budgets.filter((b) => b.month === "2026-12");
    expect(december).toEqual([
      expect.objectContaining({
        category: "Tết",
        envelopeType: "seasonal",
        limitAmount: 1_000_000,
        carryoverAmount: 700_000,
      }),
      expect.objectContaining({
        category: "Linh hoạt",
        envelopeType: "flexible",
        limitAmount: 200_000,
        carryoverAmount: -250_000,
      }),
    ]);
    expect(budgets.filter((b) => b.month === "2026-11")).toEqual([
      fund({ id: "tet" }),
      fund({
        id: "flex",
        category: "Linh hoạt",
        envelopeType: "flexible",
        limitAmount: 200_000,
        carryoverAmount: -50_000,
      }),
      fund({ id: "food", category: "Food", envelopeType: "category" }),
    ]);
  });

  it("never overwrites a current-month row the owner already made", async () => {
    const budgets = [
      fund({ id: "tet" }),
      fund({ id: "tet-dec", month: "2026-12", limitAmount: 5, carryoverAmount: 0 }),
    ];
    const prisma = createPrisma(budgets, []);
    expect(
      await rollOverFinanceFunds(prisma as never, new Date("2026-12-05T00:00:00Z"), "UTC"),
    ).toBe(0);
    expect(budgets.find((b) => b.id === "tet-dec")).toMatchObject({
      limitAmount: 5,
      carryoverAmount: 0,
    });
  });

  it("uses the owner's timezone for the month keys and spent window", async () => {
    // 2026-11-30T18:00Z is already 2026-12-01 01:00 in Ho Chi Minh, still November in UTC.
    const now = new Date("2026-11-30T18:00:00Z");
    const expenses = [
      // Nov 30 23:30 VN (16:30Z): November in both zones
      { amount: 100_000, category: "Tết", occurredAt: new Date("2026-11-30T16:30:00Z") },
      // Oct 31 23:30 UTC = Nov 1 06:30 VN: November in VN only
      { amount: 50_000, category: "Tết", occurredAt: new Date("2026-10-31T23:30:00Z") },
    ];

    const vnBudgets = [fund({ id: "tet" })];
    const vn = createPrisma(vnBudgets, expenses);
    expect(await rollOverFinanceFunds(vn as never, now, "Asia/Ho_Chi_Minh")).toBe(1);
    expect(vn.financeBudget.findMany.mock.calls[0]?.[0].where.month).toBe("2026-11");
    expect(vnBudgets.find((b) => b.month === "2026-12")?.carryoverAmount).toBe(850_000);

    const utc = createPrisma([fund({ id: "tet-oct", month: "2026-10" })], expenses);
    expect(await rollOverFinanceFunds(utc as never, now, "UTC")).toBe(1);
    expect(utc.financeBudget.findMany.mock.calls[0]?.[0].where.month).toBe("2026-10");
    const created = utc.financeBudget.createMany.mock.calls[0]?.[0].data[0];
    expect(created).toMatchObject({ month: "2026-11", carryoverAmount: 950_000 });
  });

  it("rolls December into January across the year boundary", async () => {
    const budgets = [fund({ id: "tet", month: "2026-12" })];
    const prisma = createPrisma(budgets, []);
    expect(
      await rollOverFinanceFunds(prisma as never, new Date("2027-01-01T00:00:00Z"), "UTC"),
    ).toBe(1);
    expect(budgets[1]).toMatchObject({ month: "2027-01", carryoverAmount: 1_000_000 });
  });
});
