import { db } from "@/lib/db";
import { parseItemMetadata, parseJsonObject } from "@/lib/api";
import {
  installmentState,
  isInstallmentMeta,
  isSubscriptionMeta,
  normalizeMonthlyEquivalent,
  roundCurrency,
  toFinanceNumber,
} from "@/lib/finance-commitments";
import { toIsoOrNull } from "@/lib/services/life";
import type { ItemMetadata } from "@/types/life-os";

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

export type FinanceItemLike = {
  id: string;
  type: string;
  title: string;
  status?: string;
  startDate?: Date | string | null;
  dueDate?: Date | string | null;
  metadata?: string | ItemMetadata | null;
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
  currency: string;
  recurringRule: string;
  monthlyEquivalent: number;
  dueDate: string | null;
}

export interface MonthlyInstallmentSummary {
  id: string;
  title: string;
  provider: string | null;
  total: number;
  months: number;
  paidCount: number;
  remainingCount: number;
  monthlyAmount: number;
  remainingAmount: number;
  currency: string;
  startDate: string | null;
  dueDate: string | null;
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
    fixedMonthly: number;
  };
  budgets: MonthlyFinanceBudgetSummary[];
  subscriptions: MonthlySubscriptionSummary[];
  installments: MonthlyInstallmentSummary[];
  transactions: SerializedTransaction[];
  savingsGoals: SavingsGoalSummary[];
  accounts: SerializedAccount[];
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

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

export function buildSavingsGoalMetadata(opts: {
  target: number;
  current: number;
  currency: string;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  return {
    ...opts.existing,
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

export function serializeBudget<T extends FinanceBudgetLike>(budget: T): SerializedBudget<T> {
  return {
    ...budget,
    limitAmount: toFinanceNumber(budget.limitAmount),
  } as SerializedBudget<T>;
}

export function serializeAccount<T extends FinanceAccountLike>(account: T): SerializedAccount<T> {
  return {
    ...account,
    balance: toFinanceNumber(account.balance),
  } as SerializedAccount<T>;
}

export function computeMonthlySummary(params: {
  month?: string;
  transactions: FinanceTransactionLike[];
  budgets: FinanceBudgetLike[];
  financeItems: FinanceItemLike[];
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

  const subscriptions: MonthlySubscriptionSummary[] = [];
  const installments: MonthlyInstallmentSummary[] = [];
  const savingsGoals: SavingsGoalSummary[] = [];

  for (const item of params.financeItems) {
    if (item.type !== "finance") continue;
    const meta = parseItemMetadata(item.metadata);
    if (!meta) continue;

    const isActive = (item.status ?? "active") === "active";
    const itemCurrency =
      typeof meta.currency === "string" && meta.currency.trim() ? meta.currency.trim() : currency;

    if (isActive && isSubscriptionMeta(meta)) {
      const amount = toFinanceNumber(meta.amount);
      const category =
        typeof meta.category === "string" && meta.category.trim()
          ? meta.category.trim()
          : "Hóa đơn";
      const recurringRule =
        typeof meta.recurring === "string" && meta.recurring.trim() ? meta.recurring.trim() : "";
      subscriptions.push({
        id: item.id,
        title: item.title,
        category,
        amount,
        currency: itemCurrency,
        recurringRule,
        monthlyEquivalent: normalizeMonthlyEquivalent(amount, recurringRule),
        dueDate: toIsoOrNull(item.dueDate),
      });
      continue;
    }

    if (isActive && isInstallmentMeta(meta)) {
      const state = installmentState(meta, item.startDate);
      const provider =
        typeof meta.provider === "string" && meta.provider.trim() ? meta.provider.trim() : null;
      installments.push({
        id: item.id,
        title: item.title,
        provider,
        total: state.total,
        months: state.months,
        paidCount: state.paidCount,
        remainingCount: state.remainingCount,
        monthlyAmount: state.monthlyAmount,
        remainingAmount: state.remainingAmount,
        currency: itemCurrency,
        startDate: toIsoOrNull(item.startDate),
        dueDate: state.finished ? null : toIsoOrNull(state.nextDueDate ?? item.dueDate),
      });
      continue;
    }

    if (item.status !== "archived" && meta.kind === "goal") {
      const target = toFinanceNumber(meta.target ?? meta.amount);
      const current = toFinanceNumber(meta.current);
      savingsGoals.push({
        id: item.id,
        title: item.title,
        target,
        current,
        currency: itemCurrency,
      });
    }
  }

  // shortcut: sums mixed currencies like the other totals; convert when multi-currency matters
  const fixedMonthly = roundCurrency(
    subscriptions.reduce((sum, sub) => sum + sub.monthlyEquivalent, 0) +
      installments.reduce((sum, inst) => sum + inst.monthlyAmount, 0),
  );

  return {
    month,
    currency,
    totals: { income, expense, saving, net, fixedMonthly },
    budgets,
    subscriptions,
    installments,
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

  const parsed = parseJsonObject<{ currency?: string }>(setting.value);
  return typeof parsed?.currency === "string" && parsed.currency ? parsed.currency : "VND";
}

export async function getMonthlyFinanceSummary(
  month?: string,
  userId?: string,
): Promise<MonthlyFinanceSummary> {
  const { start, end, month: resolvedMonth } = getMonthRange(month);

  const [currency, transactions, budgets, financeItems, accounts] = await Promise.all([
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
      select: {
        id: true,
        type: true,
        title: true,
        status: true,
        startDate: true,
        dueDate: true,
        metadata: true,
      },
    }),
    db.financeAccount.findMany({
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return computeMonthlySummary({
    month: resolvedMonth,
    transactions,
    budgets,
    financeItems,
    accounts,
    currency,
  });
}
