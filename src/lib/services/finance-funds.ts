import type { PrismaClient } from "@prisma/client";
import { formatMonthKeyInTimezone, getMonthBoundsInTimezone } from "@/lib/ai/timezone";
import {
  roundCurrency,
  toFinanceNumber,
  type FinanceNumericInput,
} from "@/lib/finance-commitments";
import { budgetSpent, sumExpenseByCategory } from "@/lib/services/finance";

/** Fund balance left at month end; negative when overspent, and it carries as-is. */
export function computeFundCarryover(params: {
  limitAmount: FinanceNumericInput;
  carryoverAmount: FinanceNumericInput;
  spent: number;
}): number {
  return roundCurrency(
    toFinanceNumber(params.limitAmount) + toFinanceNumber(params.carryoverAmount) - params.spent,
  );
}

function previousMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

/**
 * Copies last month's flexible/seasonal funds into the current month (owner timezone) with
 * their leftover balance as `carryoverAmount`. Never overwrites an existing current-month row.
 */
export async function rollOverFinanceFunds(
  prisma: PrismaClient,
  now: Date,
  timezone: string,
): Promise<number> {
  const currentMonth = formatMonthKeyInTimezone(now, timezone);
  const prevMonth = previousMonthKey(currentMonth);

  const funds = await prisma.financeBudget.findMany({
    where: { month: prevMonth, envelopeType: { not: "category" } },
  });
  if (funds.length === 0) return 0;

  const { start, end } = getMonthBoundsInTimezone(prevMonth, timezone);
  const expenses = await prisma.financeTransaction.findMany({
    where: { kind: "expense", occurredAt: { gte: start, lt: end } },
    select: { kind: true, amount: true, category: true },
  });
  const spentByCategory = sumExpenseByCategory(expenses);

  const { count } = await prisma.financeBudget.createMany({
    data: funds.map((fund) => ({
      month: currentMonth,
      category: fund.category,
      limitAmount: fund.limitAmount,
      currency: fund.currency,
      envelopeType: fund.envelopeType,
      carryoverAmount: computeFundCarryover({
        limitAmount: fund.limitAmount,
        carryoverAmount: fund.carryoverAmount,
        spent: budgetSpent(spentByCategory, fund.category),
      }),
    })),
    skipDuplicates: true,
  });
  return count;
}
