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
import type {
  FinanceBudgetItem,
  FinanceInstallmentItem,
  FinanceMetadata,
  FinanceSavingsGoal,
  FinanceSubscriptionItem,
  ItemMetadata,
} from "@/types/life-os";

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
  budgets: FinanceBudgetItem[];
  subscriptions: FinanceSubscriptionItem[];
  installments: FinanceInstallmentItem[];
  transactions: SerializedTransaction[];
  savingsGoals: FinanceSavingsGoal[];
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

export function resolveFinanceCurrency(
  meta: FinanceMetadata | null | undefined,
  fallback: string,
): string {
  return typeof meta?.currency === "string" && meta.currency.trim()
    ? meta.currency.trim()
    : fallback;
}

export function serializeSubscriptionItem(
  item: Pick<FinanceItemLike, "id" | "title" | "dueDate">,
  meta: FinanceMetadata,
  defaultCurrency: string,
): FinanceSubscriptionItem {
  const amount = toFinanceNumber(meta.amount);
  const category =
    typeof meta.category === "string" && meta.category.trim() ? meta.category.trim() : "Hóa đơn";
  const recurringRule =
    typeof meta.recurring === "string" && meta.recurring.trim() ? meta.recurring.trim() : "";
  return {
    id: item.id,
    title: item.title,
    category,
    amount,
    currency: resolveFinanceCurrency(meta, defaultCurrency),
    recurringRule,
    monthlyEquivalent: normalizeMonthlyEquivalent(amount, recurringRule),
    dueDate: toIsoOrNull(item.dueDate),
  };
}

export function serializeInstallmentItem(
  item: Pick<FinanceItemLike, "id" | "title" | "startDate" | "dueDate">,
  meta: FinanceMetadata,
  defaultCurrency: string,
): FinanceInstallmentItem {
  const state = installmentState(meta, item.startDate);
  const provider =
    typeof meta.provider === "string" && meta.provider.trim() ? meta.provider.trim() : null;
  return {
    id: item.id,
    title: item.title,
    provider,
    total: state.total,
    months: state.months,
    paidCount: state.paidCount,
    remainingCount: state.remainingCount,
    monthlyAmount: state.monthlyAmount,
    remainingAmount: state.remainingAmount,
    currency: resolveFinanceCurrency(meta, defaultCurrency),
    startDate: toIsoOrNull(item.startDate),
    dueDate: state.finished ? null : toIsoOrNull(state.nextDueDate ?? item.dueDate),
  };
}

export function serializeSavingsGoalItem(
  item: Pick<FinanceItemLike, "id" | "title">,
  meta: FinanceMetadata,
  defaultCurrency: string,
): FinanceSavingsGoal {
  return {
    id: item.id,
    title: item.title,
    target: toFinanceNumber(meta.target ?? meta.amount),
    current: toFinanceNumber(meta.current),
    currency: resolveFinanceCurrency(meta, defaultCurrency),
  };
}

export type FinanceItemKind = "goal" | "subscription" | "installment";

export interface MatchedFinanceItem {
  item: FinanceItemLike & { status: string };
  meta: FinanceMetadata;
}

const FINANCE_ITEM_CONFIG: Record<
  FinanceItemKind,
  {
    matches: (meta: FinanceMetadata | null | undefined) => boolean;
    titleWhereStatus: "active" | { not: "archived" };
    notFoundLabel: string;
    pluralLabel: string;
    idFieldName: string;
  }
> = {
  goal: {
    matches: (meta) => Boolean(meta && meta.kind === "goal"),
    titleWhereStatus: { not: "archived" },
    notFoundLabel: "Savings goal",
    pluralLabel: "savings goals",
    idFieldName: "goalId",
  },
  subscription: {
    matches: isSubscriptionMeta,
    titleWhereStatus: "active",
    notFoundLabel: "Subscription",
    pluralLabel: "subscriptions",
    idFieldName: "subscriptionId",
  },
  installment: {
    matches: isInstallmentMeta,
    titleWhereStatus: "active",
    notFoundLabel: "Installment",
    pluralLabel: "installments",
    idFieldName: "installmentId",
  },
};

/**
 * Look up a finance Item (savings goal, subscription, or installment) by ID or exact
 * case-insensitive trimmed title. Throws if multiple items share the same title.
 */
export async function findFinanceItem(
  kind: FinanceItemKind,
  opts: { id?: string; title?: string },
): Promise<MatchedFinanceItem | null> {
  const config = FINANCE_ITEM_CONFIG[kind];

  if (opts.id) {
    const item = await db.item.findUnique({ where: { id: opts.id } });
    if (!item || item.type !== "finance" || item.status === "archived") return null;
    const meta = parseItemMetadata(item.metadata);
    if (!meta || !config.matches(meta)) return null;
    return { item, meta };
  }

  if (opts.title) {
    const trimmedTitle = opts.title.trim();
    if (!trimmedTitle) return null;
    const normalized = trimmedTitle.toLowerCase();
    const candidates = await db.item.findMany({
      where: { type: "finance", status: config.titleWhereStatus },
      orderBy: { createdAt: "asc" },
    });
    const matches: MatchedFinanceItem[] = [];
    for (const candidate of candidates) {
      const meta = parseItemMetadata(candidate.metadata);
      if (meta && config.matches(meta) && candidate.title.trim().toLowerCase() === normalized) {
        matches.push({ item: candidate, meta });
      }
    }
    if (matches.length > 1) {
      const ids = matches
        .slice(0, 5)
        .map((m) => m.item.id)
        .join(", ");
      throw new Error(
        `Multiple ${config.pluralLabel} match title "${trimmedTitle}" (${ids}). Please provide an explicit ${config.idFieldName} instead.`,
      );
    }
    return matches[0] ?? null;
  }

  return null;
}

export async function requireFinanceItem(
  kind: FinanceItemKind,
  opts: { id?: string; title?: string },
): Promise<MatchedFinanceItem> {
  const found = await findFinanceItem(kind, opts);
  if (!found) {
    throw new Error(`${FINANCE_ITEM_CONFIG[kind].notFoundLabel} not found.`);
  }
  return found;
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

  const budgets: FinanceBudgetItem[] = params.budgets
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

  const subscriptions: FinanceSubscriptionItem[] = [];
  const installments: FinanceInstallmentItem[] = [];
  const savingsGoals: FinanceSavingsGoal[] = [];

  for (const item of params.financeItems) {
    if (item.type !== "finance") continue;
    const meta = parseItemMetadata(item.metadata);
    if (!meta) continue;

    const isActive = (item.status ?? "active") === "active";
    if (isActive && isSubscriptionMeta(meta)) {
      subscriptions.push(serializeSubscriptionItem(item, meta, currency));
    } else if (isActive && isInstallmentMeta(meta)) {
      installments.push(serializeInstallmentItem(item, meta, currency));
    } else if (item.status !== "archived" && meta.kind === "goal") {
      savingsGoals.push(serializeSavingsGoalItem(item, meta, currency));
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
