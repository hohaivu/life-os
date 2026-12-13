import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  formatMonthKeyInTimezone,
  getEffectiveTimezone,
  getMonthBoundsInTimezone,
} from "@/lib/ai/timezone";
import { bad, parseItemMetadata } from "@/lib/api";
import { toIsoOrNull } from "@/lib/dates";
import {
  installmentState,
  isInstallmentMeta,
  isSubscriptionMeta,
  normalizeFinanceCategory,
  normalizeMonthlyEquivalent,
  resolveFinanceCurrency,
  roundCurrency,
  toFinanceNumber,
  type FinanceNumericInput,
} from "@/lib/finance-commitments";
import {
  getPrefsCurrency,
  getPrefsTimezone,
  loadStoredPrefs,
  resolveUserTimezone,
} from "@/lib/services/preferences";

export { resolveUserTimezone };
import type {
  FinanceBudgetItem,
  FinanceInstallmentItem,
  FinanceMetadata,
  FinanceSavingsGoal,
  FinanceSubscriptionItem,
  ItemMetadata,
} from "@/types/life-os";

export class FinanceServiceError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "FinanceServiceError";
    this.status = status;
  }
}

export function financeServiceErrorResponse(err: unknown): Response | null {
  return err instanceof FinanceServiceError ? bad(err.message, err.status) : null;
}

export function handleFinanceServiceError(err: unknown): Response {
  const res = financeServiceErrorResponse(err);
  if (res) return res;
  throw err;
}

export const FINANCE_TX_ACCOUNT_INCLUDE = {
  account: { select: { id: true, name: true, type: true, currency: true } },
} as const;

export function sumIncomeExpense(
  transactions: ReadonlyArray<{ kind: string; amount: FinanceNumericInput }>,
): { income: number; expense: number; net: number } {
  let rawIncome = 0;
  let rawExpense = 0;
  for (const tx of transactions) {
    const amount = toFinanceNumber(tx.amount);
    if (tx.kind === "income") rawIncome += amount;
    else if (tx.kind === "expense") rawExpense += amount;
  }
  const income = roundCurrency(rawIncome);
  const expense = roundCurrency(rawExpense);
  return { income, expense, net: roundCurrency(income - expense) };
}

/** Expense totals keyed by normalized category; the one spent rule budgets and fund rollover share. */
export function sumExpenseByCategory(
  transactions: ReadonlyArray<{ kind: string; amount: FinanceNumericInput; category: string }>,
): Map<string, number> {
  const spent = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.kind !== "expense") continue;
    const key = normalizeFinanceCategory(tx.category);
    spent.set(key, roundCurrency((spent.get(key) ?? 0) + toFinanceNumber(tx.amount)));
  }
  return spent;
}

export function budgetSpent(spentByCategory: Map<string, number>, category: string): number {
  return spentByCategory.get(normalizeFinanceCategory(category)) ?? 0;
}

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
  envelopeType?: string;
  carryoverAmount?: number | string | { toNumber(): number };
};

export type FinanceAccountLike = {
  id: string;
  name: string;
  type: string;
  balance: number | string | { toNumber(): number };
  currency?: string;
  balanceAsOf?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type SerializedTransaction<T extends FinanceTransactionLike = FinanceTransactionLike> = {
  [K in keyof T]: K extends "amount" ? number : T[K];
};

export type SerializedBudget<T extends FinanceBudgetLike = FinanceBudgetLike> = {
  [K in keyof T]: K extends "limitAmount" | "carryoverAmount" ? number : T[K];
};

export type SerializedAccount<T extends FinanceAccountLike = FinanceAccountLike> = {
  [K in keyof Omit<T, "balance" | "balanceAsOf">]: T[K];
} & {
  balance: number;
  balanceAsOf: string;
};

export const FINANCE_ITEM_SELECT = {
  id: true,
  type: true,
  title: true,
  status: true,
  startDate: true,
  dueDate: true,
  metadata: true,
} as const;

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

export function getMonthRange(
  month?: string,
  timeZone = getEffectiveTimezone(),
): { start: Date; end: Date; month: string } {
  const effectiveTimeZone = getEffectiveTimezone(timeZone);
  const candidate = month?.trim();
  const resolvedMonth =
    candidate && MONTH_RE.test(candidate)
      ? candidate
      : formatMonthKeyInTimezone(new Date(), effectiveTimeZone);
  const { start, end } = getMonthBoundsInTimezone(resolvedMonth, effectiveTimeZone);

  return { start, end, month: resolvedMonth };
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
    fee: state.fee,
    obligationTotal: state.obligationTotal,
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
    currency: typeof meta.currency === "string" && meta.currency ? meta.currency : defaultCurrency,
  };
}

export type FinanceItemKind = "goal" | "subscription" | "installment";

export type FinanceItemDbClient = Pick<Prisma.TransactionClient, "item">;

export interface MatchedFinanceItem {
  item: FinanceItemLike & { status: string };
  meta: FinanceMetadata;
}

const FINANCE_ITEM_CONFIG: Record<
  FinanceItemKind,
  {
    matches: (meta: FinanceMetadata | null | undefined) => boolean;
    titleWhereStatus: "active" | { not: "archived" };
    allowArchivedById: boolean;
    rejectDuplicateTitle: boolean;
    notFoundLabel: string;
    pluralLabel: string;
    idFieldName: string;
  }
> = {
  goal: {
    matches: (meta) => Boolean(meta && meta.kind === "goal"),
    titleWhereStatus: { not: "archived" },
    allowArchivedById: true,
    rejectDuplicateTitle: false,
    notFoundLabel: "Savings goal",
    pluralLabel: "savings goals",
    idFieldName: "goalId",
  },
  subscription: {
    matches: isSubscriptionMeta,
    titleWhereStatus: "active",
    allowArchivedById: false,
    rejectDuplicateTitle: true,
    notFoundLabel: "Subscription",
    pluralLabel: "subscriptions",
    idFieldName: "subscriptionId",
  },
  installment: {
    matches: isInstallmentMeta,
    titleWhereStatus: "active",
    allowArchivedById: false,
    rejectDuplicateTitle: true,
    notFoundLabel: "Installment",
    pluralLabel: "installments",
    idFieldName: "installmentId",
  },
};

export async function findMatchingFinanceItemsByTitle(
  kind: FinanceItemKind,
  title: string,
  client: FinanceItemDbClient = db,
): Promise<MatchedFinanceItem[]> {
  const config = FINANCE_ITEM_CONFIG[kind];
  const normalized = normalizeFinanceCategory(title);
  if (!normalized) return [];

  const candidates = await client.item.findMany({
    where: { type: "finance", status: config.titleWhereStatus },
    orderBy: { createdAt: "asc" },
    select: FINANCE_ITEM_SELECT,
  });
  const matches: MatchedFinanceItem[] = [];
  for (const candidate of candidates) {
    if (normalizeFinanceCategory(candidate.title) !== normalized) continue;
    const meta = parseItemMetadata(candidate.metadata);
    if (meta && config.matches(meta)) {
      matches.push({ item: candidate, meta });
    }
  }
  return matches;
}

/**
 * Look up a finance Item (savings goal, subscription, or installment) by ID or exact
 * case-insensitive trimmed title. Preserves base oldest-match & archived-ID lookup for goals
 * while enforcing active-only and unambiguous title matches for subscriptions & installments.
 */
export async function findFinanceItem(
  kind: FinanceItemKind,
  opts: { id?: string; title?: string },
  client: FinanceItemDbClient = db,
): Promise<MatchedFinanceItem | null> {
  const config = FINANCE_ITEM_CONFIG[kind];

  if (opts.id) {
    const item = await client.item.findUnique({
      where: { id: opts.id },
      select: FINANCE_ITEM_SELECT,
    });
    if (!item || item.type !== "finance") return null;
    if (!config.allowArchivedById && item.status === "archived") return null;
    const meta = parseItemMetadata(item.metadata);
    if (!meta || !config.matches(meta)) return null;
    return { item, meta };
  }

  if (opts.title) {
    const trimmedTitle = opts.title.trim();
    if (!trimmedTitle) return null;
    const matches = await findMatchingFinanceItemsByTitle(kind, trimmedTitle, client);
    if (config.rejectDuplicateTitle && matches.length > 1) {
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
  client: FinanceItemDbClient = db,
): Promise<MatchedFinanceItem> {
  const found = await findFinanceItem(kind, opts, client);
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
    ...(budget.carryoverAmount !== undefined && {
      carryoverAmount: toFinanceNumber(budget.carryoverAmount),
    }),
  } as SerializedBudget<T>;
}

export function serializeAccount<T extends FinanceAccountLike>(account: T): SerializedAccount<T> {
  const balanceAsOf =
    toIsoOrNull(account.balanceAsOf) ??
    toIsoOrNull(account.updatedAt) ??
    toIsoOrNull(account.createdAt) ??
    new Date(0).toISOString();
  return {
    ...account,
    balance: toFinanceNumber(account.balance),
    balanceAsOf,
  } as SerializedAccount<T>;
}

export function classifyFinanceItems(
  financeItems: FinanceItemLike[],
  currency = "VND",
): {
  subscriptions: FinanceSubscriptionItem[];
  installments: FinanceInstallmentItem[];
  savingsGoals: FinanceSavingsGoal[];
} {
  const subscriptions: FinanceSubscriptionItem[] = [];
  const installments: FinanceInstallmentItem[] = [];
  const savingsGoals: FinanceSavingsGoal[] = [];

  for (const item of financeItems) {
    if (item.type !== "finance" || item.status === "archived") continue;
    const meta = parseItemMetadata(item.metadata);
    if (!meta) continue;

    const isActive = (item.status ?? "active") === "active";
    if (isActive && isSubscriptionMeta(meta)) {
      subscriptions.push(serializeSubscriptionItem(item, meta, currency));
    } else if (isActive && isInstallmentMeta(meta)) {
      installments.push(serializeInstallmentItem(item, meta, currency));
    }
    if (meta.kind === "goal") {
      savingsGoals.push(serializeSavingsGoalItem(item, meta, currency));
    }
  }

  return { subscriptions, installments, savingsGoals };
}

export async function findActiveFinanceItems() {
  return db.item.findMany({
    where: { type: "finance", status: "active" },
    orderBy: { createdAt: "asc" },
    select: FINANCE_ITEM_SELECT,
  });
}

export async function listActiveCommitments(defaultCurrency = "VND"): Promise<{
  subscriptions: FinanceSubscriptionItem[];
  installments: FinanceInstallmentItem[];
}> {
  const items = await findActiveFinanceItems();
  const { subscriptions, installments } = classifyFinanceItems(items, defaultCurrency);
  return { subscriptions, installments };
}

export function computeMonthlySummary(params: {
  month?: string;
  transactions: FinanceTransactionLike[];
  budgets: FinanceBudgetLike[];
  financeItems: FinanceItemLike[];
  accounts: FinanceAccountLike[];
  currency?: string;
  timeZone?: string;
}): MonthlyFinanceSummary {
  const { start, end, month } = getMonthRange(params.month, params.timeZone);
  const currency = params.currency || "VND";

  const startMs = start.getTime();
  const endMs = end.getTime();

  const monthTransactions = params.transactions
    .filter((tx) => {
      const occurred = tx.occurredAt instanceof Date ? tx.occurredAt : new Date(tx.occurredAt);
      const ms = occurred.getTime();
      return !Number.isNaN(ms) && ms >= startMs && ms < endMs;
    })
    .map(serializeTransaction);

  let income = 0;
  let expense = 0;
  let saving = 0;
  const spentByCategory = sumExpenseByCategory(monthTransactions);

  for (const tx of monthTransactions) {
    if (tx.kind === "income") {
      income += tx.amount;
    } else if (tx.kind === "expense") {
      expense += tx.amount;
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
      const carryoverAmount = toFinanceNumber(b.carryoverAmount ?? 0);
      const available = roundCurrency(limitAmount + carryoverAmount);
      const spent = budgetSpent(spentByCategory, b.category);
      const remaining = roundCurrency(available - spent);
      const percent = available > 0 ? Math.round((spent / available) * 100) : 0;
      return {
        id: b.id,
        category: b.category,
        envelopeType: b.envelopeType ?? "category",
        limitAmount,
        carryoverAmount,
        available,
        spent,
        remaining,
        percent,
      };
    });

  const { subscriptions, installments, savingsGoals } = classifyFinanceItems(
    params.financeItems,
    currency,
  );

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

export async function resolveUserCurrency(userId?: string): Promise<string> {
  return getPrefsCurrency(await loadStoredPrefs(userId));
}

export async function getMonthlyFinanceSummary(
  month?: string,
  userId?: string,
  defaultCurrency?: string,
  timeZone?: string,
): Promise<MonthlyFinanceSummary> {
  const trimmedTimeZone = timeZone?.trim();
  const prefs = !defaultCurrency || !trimmedTimeZone ? await loadStoredPrefs(userId) : null;
  const currency = defaultCurrency || getPrefsCurrency(prefs);
  const resolvedTimeZone = trimmedTimeZone
    ? getEffectiveTimezone(trimmedTimeZone)
    : getPrefsTimezone(prefs);
  const { start, end, month: resolvedMonth } = getMonthRange(month, resolvedTimeZone);

  const [transactions, budgets, financeItems, accounts] = await Promise.all([
    db.financeTransaction.findMany({
      where: { occurredAt: { gte: start, lt: end } },
      orderBy: { occurredAt: "desc" },
      include: FINANCE_TX_ACCOUNT_INCLUDE,
    }),
    db.financeBudget.findMany({
      where: { month: resolvedMonth },
      orderBy: { category: "asc" },
    }),
    db.item.findMany({
      where: { type: "finance", status: { not: "archived" } },
      orderBy: { createdAt: "asc" },
      select: FINANCE_ITEM_SELECT,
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
    timeZone: resolvedTimeZone,
  });
}
