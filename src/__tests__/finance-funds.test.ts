import { describe, expect, it, vi } from "vite-plus/test";
import { rollOverFinanceFunds } from "@/lib/services/finance-funds";

type BudgetRow = {
  id: string;
  month: string;
  category: string;
  limitAmount: number;
  currency: string;
  envelopeType: string;
  carryoverAmount: number;
  rolledOver?: boolean;
};

/** In-memory financeBudget honouring the unique (month, category) key like Postgres: a conflict rejects unless skipDuplicates. */
function createPrisma(
  budgets: BudgetRow[],
  expenses: Array<{ amount: number; category: string; occurredAt: Date }>,
) {
  const prisma = {
    financeBudget: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { month: string; envelopeType: { not: string }; rolledOver: boolean };
        }) =>
          budgets.filter(
            (b) =>
              b.month === where.month &&
              b.envelopeType !== where.envelopeType.not &&
              (b.rolledOver ?? false) === where.rolledOver,
          ),
      ),
      createMany: vi.fn(
        async ({
          data,
          skipDuplicates,
        }: {
          data: Omit<BudgetRow, "id">[];
          skipDuplicates?: boolean;
        }) => {
          let count = 0;
          for (const row of data) {
            if (budgets.some((b) => b.month === row.month && b.category === row.category)) {
              if (!skipDuplicates) throw new Error("Unique constraint failed on (month, category)");
              continue;
            }
            budgets.push({ id: `new-${budgets.length}`, ...row });
            count++;
          }
          return { count };
        },
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<BudgetRow> }) => {
          const rows = budgets.filter((b) => where.id.in.includes(b.id));
          for (const row of rows) Object.assign(row, data);
          return { count: rows.length };
        },
      ),
    },
    // Array form: the ops were already started above, as with Prisma's batch API in this double.
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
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
      fund({ id: "tet", rolledOver: true }),
      fund({
        id: "flex",
        category: "Linh hoạt",
        envelopeType: "flexible",
        limitAmount: 200_000,
        carryoverAmount: -50_000,
        rolledOver: true,
      }),
      fund({ id: "food", category: "Food", envelopeType: "category" }),
    ]);
  });

  it("does not re-create a rolled-over fund the owner deleted", async () => {
    const budgets = [fund({ id: "tet" })];
    const prisma = createPrisma(budgets, []);
    const now = new Date("2026-12-05T00:00:00Z");
    expect(await rollOverFinanceFunds(prisma as never, now, "UTC")).toBe(1);

    budgets.splice(
      budgets.findIndex((b) => b.month === "2026-12"),
      1,
    );
    expect(await rollOverFinanceFunds(prisma as never, now, "UTC")).toBe(0);
    expect(budgets.filter((b) => b.month === "2026-12")).toEqual([]);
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
