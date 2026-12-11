import { db } from "@/lib/db";

export type FinanceTransactionLike = {
  id: string;
  kind: string;
  amount: number | string | { toNumber(): number };
  currency?: string;
  category: string;
  note?: string | null;
  occurredAt: Date | string;
  accountId?: string | null;
  projectId?: string | null;
  recurringRule?: string | null;
};

export type FinanceBudgetLike = {
  id: string;
  month: string;
  category: string;
  limitAmount: number | string | { toNumber(): number };
  currency?: string;
};

export type FinanceAccountLike = {
  id: string;
  name: string;
  type: string;
  balance: number | string | { toNumber(): number };
  currency?: string;
};

export type SerializedTransaction<T extends FinanceTransactionLike = FinanceTransactionLike> = {
  [K in keyof T]: K extends "amount" ? number : T[K];
};

export type SerializedBudget<T extends FinanceBudgetLike = FinanceBudgetLike> = {
  [K in keyof T]: K extends "limitAmount" ? number : T[K];
};

export type SerializedAccount<T extends FinanceAccountLike = FinanceAccountLike> = {
  [K in keyof T]: K extends "balance" ? number : T[K];
};

export type SavingsGoalItemLike = {
  id: string;
  type: string;
  title: string;
  status?: string;
  metadata?: string | Record<string, unknown> | null;
};

export interface MonthlyFinanceBudgetSummary {
  id: string;
  category: string;
  limitAmount: number;
  spent: number;
  remaining: number;
  percent: number;
}

export interface MonthlySubscriptionSummary {
  id: string;
  title: string;
  category: string;
  amount: number;
  recurringRule: string;
  monthlyEquivalent: number;
}

export interface SavingsGoalSummary {
  id: string;
  title: string;
  target: number;
  current: number;
  currency: string;
}

export interface MonthlyFinanceSummary {
  month: string;
  currency: string;
  totals: {
    income: number;
    expense: number;
    saving: number;
    net: number;
  };
  budgets: MonthlyFinanceBudgetSummary[];
  subscriptions: MonthlySubscriptionSummary[];
  transactions: SerializedTransaction[];
  savingsGoals: SavingsGoalSummary[];
  accounts: SerializedAccount[];
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function toFinanceNumber(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === "object" && "toNumber" in value && typeof (value as { toNumber: unknown }).toNumber === "function") {
    const parsed = (value as { toNumber: () => number }).toNumber();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const coerced = Number(value);
  return Number.isFinite(coerced) ? coerced : 0;
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function getCurrentMonthString(): string {
  const timeZone = process.env.USER_TIMEZONE || "UTC";
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(now);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) {
      return `${year}-${month}`;
    }
  } catch {
    // Fall back to UTC if USER_TIMEZONE is invalid
  }
  const utcYear = now.getUTCFullYear();
  const utcMonth = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${utcYear}-${utcMonth}`;
}

export function normalizeMonthlyEquivalent(amount: number, recurringRule?: string | null): number {
  const safeAmount = toFinanceNumber(amount);
  if (safeAmount <= 0 || !recurringRule) return 0;

  switch (recurringRule.trim().toLowerCase()) {
    case "daily":
      return roundCurrency(safeAmount * 30);
    case "weekly":
      return roundCurrency(safeAmount * 4.33);
    case "monthly":
      return roundCurrency(safeAmount);
    case "yearly":
      return roundCurrency(safeAmount / 12);
    default:
      return 0;
  }
}

export function getMonthRange(month?: string): { start: Date; end: Date; month: string } {
  const candidate = month?.trim();
  const resolvedMonth = candidate && MONTH_RE.test(candidate) ? candidate : getCurrentMonthString();
  const match = MONTH_RE.exec(resolvedMonth);
  const year = Number(match![1]);
  const monthNumber = Number(match![2]); // 1..12

  const start = new Date(Date.UTC(year, monthNumber - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthNumber, 0, 23, 59, 59, 999));

  return { start, end, month: resolvedMonth };
}

export function parseItemMetadata(metadata: SavingsGoalItemLike["metadata"]): Record<string, unknown> | null {
  if (!metadata) return null;
  if (typeof metadata === "string") {
    try {
      const parsed = JSON.parse(metadata);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof metadata === "object" ? metadata : null;
}

export function buildSavingsGoalMetadata(opts: {
  target: number;
  current: number;
  currency: string;
  existing?: Record<string, unknown> | null;
}): Record<string, unknown> {
  return {
    ...(opts.existing ?? {}),
    kind: "goal",
    target: opts.target,
    amount: opts.target,
    current: opts.current,
    currency: opts.currency,
  };
}

export function serializeTransaction<T extends FinanceTransactionLike>(
  tx: T,
): SerializedTransaction<T> {
  return {
    ...tx,
    amount: toFinanceNumber(tx.amount),
  } as SerializedTransaction<T>;
}

export function serializeBudget<T extends FinanceBudgetLike>(
  budget: T,
): SerializedBudget<T> {
  return {
    ...budget,
    limitAmount: toFinanceNumber(budget.limitAmount),
  } as SerializedBudget<T>;
}

export function serializeAccount<T extends FinanceAccountLike>(
  account: T,
): SerializedAccount<T> {
  return {
    ...account,
    balance: toFinanceNumber(account.balance),
  } as SerializedAccount<T>;
}

export function computeMonthlySummary(params: {
  month?: string;
  transactions: FinanceTransactionLike[];
  budgets: FinanceBudgetLike[];
  savingsGoalItems: SavingsGoalItemLike[];
  accounts: FinanceAccountLike[];
  currency?: string;
}): MonthlyFinanceSummary {
  const { start, end, month } = getMonthRange(params.month);
  const currency = params.currency || "VND";

  const startMs = start.getTime();
  const endMs = end.getTime();

  const monthTransactions = params.transactions
    .filter((tx) => {
      const occurred = tx.occurredAt instanceof Date ? tx.occurredAt : new Date(tx.occurredAt);
      const ms = occurred.getTime();
      return !Number.isNaN(ms) && ms >= startMs && ms <= endMs;
    })
    .map(serializeTransaction);

  let income = 0;
  let expense = 0;
  let saving = 0;
  const spentByCategory = new Map<string, number>();

  for (const tx of monthTransactions) {
    if (tx.kind === "income") {
      income += tx.amount;
    } else if (tx.kind === "expense") {
      expense += tx.amount;
      const key = tx.category.trim().toLowerCase();
      spentByCategory.set(key, roundCurrency((spentByCategory.get(key) ?? 0) + tx.amount));
    } else if (tx.kind === "saving") {
      saving += tx.amount;
    }
  }

  income = roundCurrency(income);
  expense = roundCurrency(expense);
  saving = roundCurrency(saving);
  const net = roundCurrency(income - expense);

  const budgets: MonthlyFinanceBudgetSummary[] = params.budgets
    .filter((b) => b.month === month)
    .map((b) => {
      const limitAmount = toFinanceNumber(b.limitAmount);
      const spent = spentByCategory.get(b.category.trim().toLowerCase()) ?? 0;
      const remaining = roundCurrency(limitAmount - spent);
      const percent = limitAmount > 0 ? Math.round((spent / limitAmount) * 100) : 0;
      return {
        id: b.id,
        category: b.category,
        limitAmount,
        spent,
        remaining,
        percent,
      };
    });

  const subscriptions: MonthlySubscriptionSummary[] = monthTransactions
    .filter((tx) => tx.kind === "expense" && Boolean(tx.recurringRule) && tx.recurringRule !== "one-time")
    .map((tx) => ({
      id: tx.id,
      title: tx.note?.trim() || tx.category,
      category: tx.category,
      amount: tx.amount,
      recurringRule: tx.recurringRule!,
      monthlyEquivalent: normalizeMonthlyEquivalent(tx.amount, tx.recurringRule),
    }));

  const savingsGoals: SavingsGoalSummary[] = [];
  for (const item of params.savingsGoalItems) {
    if (item.type !== "finance" || item.status === "archived") continue;
    const meta = parseItemMetadata(item.metadata);
    if (!meta || meta.kind !== "goal") continue;
    const target = toFinanceNumber(meta.target ?? meta.amount);
    const current = toFinanceNumber(meta.current);
    const goalCurrency = typeof meta.currency === "string" && meta.currency ? meta.currency : currency;
    savingsGoals.push({
      id: item.id,
      title: item.title,
      target,
      current,
      currency: goalCurrency,
    });
  }

  return {
    month,
    currency,
    totals: { income, expense, saving, net },
    budgets,
    subscriptions,
    transactions: monthTransactions,
    savingsGoals,
    accounts: params.accounts.map(serializeAccount),
  };
}

async function resolveUserCurrency(userId?: string): Promise<string> {
  let targetUserId = userId;
  if (!targetUserId || targetUserId === "api-token") {
    const primaryUser = await db.user.findFirst({
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    targetUserId = primaryUser?.id;
  }

  if (!targetUserId) return "VND";

  const setting = await db.setting.findUnique({ where: { id: `prefs-${targetUserId}` } });
  if (!setting?.value) return "VND";

  try {
    const parsed = JSON.parse(setting.value) as { currency?: unknown };
    return typeof parsed.currency === "string" && parsed.currency ? parsed.currency : "VND";
  } catch {
    return "VND";
  }
}

export async function getMonthlyFinanceSummary(month?: string, userId?: string): Promise<MonthlyFinanceSummary> {
  const { start, end, month: resolvedMonth } = getMonthRange(month);

  const [currency, transactions, budgets, savingsGoalItems, accounts] = await Promise.all([
    resolveUserCurrency(userId),
    db.financeTransaction.findMany({
      where: { occurredAt: { gte: start, lte: end } },
      orderBy: { occurredAt: "desc" },
      include: {
        account: {
          select: { id: true, name: true, type: true, currency: true },
        },
      },
    }),
    db.financeBudget.findMany({
      where: { month: resolvedMonth },
      orderBy: { category: "asc" },
    }),
    db.item.findMany({
      where: { type: "finance", status: { not: "archived" } },
      orderBy: { createdAt: "asc" },
      select: { id: true, type: true, title: true, status: true, metadata: true },
    }),
    db.financeAccount.findMany({
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return computeMonthlySummary({
    month: resolvedMonth,
    transactions,
    budgets,
    savingsGoalItems,
    accounts,
    currency,
  });
}
