import {
  formatDateKeyInTimezone,
  getEffectiveTimezone,
  getLocalDateStartInstant,
} from "@/lib/ai/timezone";
import { formatCurrency } from "@/lib/currency";
import {
  countInstallmentPeriodsDueBefore,
  parseBillingDateOrNull,
  parseDateOrNull,
  roundCurrency,
  toFinanceNumber,
} from "@/lib/finance-commitments";
import { normalizeRecurrenceRule, stepRecurrenceDate } from "@/lib/recurrence";
import type {
  FinanceInstallmentItem,
  FinanceSubscriptionItem,
  SafeToSpendInstallmentItem,
  SafeToSpendMissingField,
  SafeToSpendResult,
  SafeToSpendSettings,
  SafeToSpendSubscriptionItem,
} from "@/types/life-os";

export type {
  SafeToSpendInstallmentItem,
  SafeToSpendMissingField,
  SafeToSpendResult,
  SafeToSpendSettings,
  SafeToSpendStatus,
  SafeToSpendSubscriptionItem,
} from "@/types/life-os";

export interface SafeToSpendAccountInput {
  type: string;
  balance: number | string | { toNumber(): number };
  currency?: string | null;
  balanceAsOf?: Date | string | null;
}

export interface SafeToSpendTransactionInput {
  kind: string;
  amount: number | string | { toNumber(): number };
  currency?: string | null;
  occurredAt: Date | string;
}

export interface ComputeSafeToSpendInput {
  now?: Date;
  timeZone?: string;
  currency?: string;
  settings: SafeToSpendSettings;
  accounts: SafeToSpendAccountInput[];
  transactionsSinceAnchor: SafeToSpendTransactionInput[];
  subscriptions: FinanceSubscriptionItem[];
  installments: FinanceInstallmentItem[];
  purchaseAmount?: number | null;
}

const MAX_SUBSCRIPTION_OCCURRENCE_STEPS = 400;
const MS_PER_DAY = 86_400_000;

function normalizeCurrencyCode(value: string | null | undefined, fallback = "VND"): string {
  const trimmed = value?.trim().toUpperCase();
  return trimmed || fallback;
}

function daysInCivilMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDateKeyParts(dateKey: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateKey.split("-").map(Number);
  return { year: y, month: m, day: d };
}

function formatCivilDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function resolvePaydayWindow(
  todayKey: string,
  paydayDayOfMonth: number | null,
  timeZone: string,
): {
  todayStart: Date | null;
  nextPayday: string | null;
  paydayStart: Date | null;
  daysUntilPayday: number | null;
} {
  if (paydayDayOfMonth === null) {
    return {
      todayStart: null,
      nextPayday: null,
      paydayStart: null,
      daysUntilPayday: null,
    };
  }

  const { year: todayYear, month: todayMonth, day: todayDay } = parseDateKeyParts(todayKey);
  const todayStart = getLocalDateStartInstant(todayYear, todayMonth, todayDay, timeZone);

  const clampedThisMonth = Math.min(paydayDayOfMonth, daysInCivilMonth(todayYear, todayMonth));
  let paydayYear = todayYear;
  let paydayMonth = todayMonth;
  let paydayDay = clampedThisMonth;

  if (todayDay >= clampedThisMonth) {
    paydayYear = todayMonth === 12 ? todayYear + 1 : todayYear;
    paydayMonth = todayMonth === 12 ? 1 : todayMonth + 1;
    paydayDay = Math.min(paydayDayOfMonth, daysInCivilMonth(paydayYear, paydayMonth));
  }

  const nextPayday = formatCivilDateKey(paydayYear, paydayMonth, paydayDay);
  const paydayStart = getLocalDateStartInstant(paydayYear, paydayMonth, paydayDay, timeZone);
  const todayUtcMs = Date.UTC(todayYear, todayMonth - 1, todayDay);
  const paydayUtcMs = Date.UTC(paydayYear, paydayMonth - 1, paydayDay);
  const daysUntilPayday = Math.max(1, Math.round((paydayUtcMs - todayUtcMs) / MS_PER_DAY));

  return {
    todayStart,
    nextPayday,
    paydayStart,
    daysUntilPayday,
  };
}

export function classifySafeToSpendAccountType(type: string): "asset" | "liability" | null {
  const normalized = type.trim().toLowerCase();
  if (normalized === "cash" || normalized === "bank") return "asset";
  if (normalized === "credit" || normalized === "debt") return "liability";
  return null;
}

export function isLiabilityAccountType(type: string): boolean {
  return classifySafeToSpendAccountType(type) === "liability";
}

/**
 * Resolve the single latest `balanceAsOf` timestamp across included accounts in the user's
 * currency. Used by both the DB loader and the pure Safe-to-Spend engine.
 */
export function findSafeToSpendAnchor(
  accounts: ReadonlyArray<SafeToSpendAccountInput>,
  currency = "VND",
): Date | null {
  const userCurrency = normalizeCurrencyCode(currency);
  // shortcut: one anchor for all accounts; upgrade to per-account anchors if transactions get an account picker
  let latestMs: number | null = null;
  for (const account of accounts) {
    const accountCurrency = normalizeCurrencyCode(account.currency, userCurrency);
    if (accountCurrency !== userCurrency) continue;
    if (!classifySafeToSpendAccountType(account.type)) continue;
    const balanceAsOf = parseDateOrNull(account.balanceAsOf);
    if (!balanceAsOf) continue;
    const ms = balanceAsOf.getTime();
    if (latestMs === null || ms > latestMs) {
      latestMs = ms;
    }
  }
  return latestMs === null ? null : new Date(latestMs);
}

export type BillSplitRepaymentMode = "income" | "lower_expense";

export interface ResolveBillSplitRepaymentInput {
  billAmount: number | string | { toNumber(): number };
  repaidAmount: number | string | { toNumber(): number };
  billOccurredAt: Date | string;
  repaymentOccurredAt: Date | string;
  anchor: Date | string | null;
}

export interface BillSplitRepaymentResolution {
  mode: BillSplitRepaymentMode;
  repaidAmount: number;
  nextExpenseAmount: number | null;
}

/**
 * Resolve how a bill-split repayment applies relative to the Safe-to-Spend balance anchor:
 * - Bill dated at or before `anchor` and repayment arrives after `anchor` -> `income`
 *   (counts as new incoming money in Safe-to-Spend; pre-anchor expense stays untouched).
 * - Bill dated after `anchor` (or no anchor, or repayment at/before anchor) -> `lower_expense`
 *   (lowers the original expense by `repaidAmount`, with no `income` row and no double count).
 */
export function resolveBillSplitRepayment(
  input: ResolveBillSplitRepaymentInput,
): BillSplitRepaymentResolution {
  const billAmount = roundCurrency(toFinanceNumber(input.billAmount));
  const repaidAmount = roundCurrency(toFinanceNumber(input.repaidAmount));
  const billDate = parseDateOrNull(input.billOccurredAt);
  const repaymentDate = parseDateOrNull(input.repaymentOccurredAt);
  const anchorDate = parseDateOrNull(input.anchor);

  if (
    anchorDate !== null &&
    billDate !== null &&
    repaymentDate !== null &&
    billDate.getTime() <= anchorDate.getTime() &&
    repaymentDate.getTime() > anchorDate.getTime()
  ) {
    return {
      mode: "income",
      repaidAmount,
      nextExpenseAmount: null,
    };
  }

  return {
    mode: "lower_expense",
    repaidAmount,
    nextExpenseAmount: roundCurrency(billAmount - repaidAmount),
  };
}

function roundPerDay(rawPerDay: number, currency: string): number {
  return currency === "VND" ? Math.round(rawPerDay) : roundCurrency(rawPerDay);
}

function formatDayMonth(dateKey: string): string {
  const parts = dateKey.split("-");
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}`;
}

/**
 * Pure Safe-to-Spend engine (report 6.1): calculates spendable money until the next payday
 * without any DB access.
 */
export function computeSafeToSpend(input: ComputeSafeToSpendInput): SafeToSpendResult {
  const now = input.now ?? new Date();
  const timeZone = getEffectiveTimezone(input.timeZone);
  const currency = normalizeCurrencyCode(input.currency);
  const paydayDayOfMonth =
    typeof input.settings.paydayDayOfMonth === "number" &&
    Number.isInteger(input.settings.paydayDayOfMonth) &&
    input.settings.paydayDayOfMonth >= 1 &&
    input.settings.paydayDayOfMonth <= 31
      ? input.settings.paydayDayOfMonth
      : null;
  const essentialsPerDay = Math.max(0, toFinanceNumber(input.settings.essentialsPerDay));
  const minimumBuffer = Math.max(0, toFinanceNumber(input.settings.minimumBuffer));

  const skipped = {
    otherCurrencyAccounts: 0,
    otherCurrencyTransactions: 0,
    otherCurrencySubscriptions: 0,
    otherCurrencyInstallments: 0,
    undatedSubscriptions: 0,
  };

  let accountsSum = 0;
  let includedAccountsCount = 0;

  for (const account of input.accounts) {
    const accountCurrency = normalizeCurrencyCode(account.currency, currency);
    if (accountCurrency !== currency) {
      skipped.otherCurrencyAccounts++;
      continue;
    }

    const kind = classifySafeToSpendAccountType(account.type);
    if (!kind) {
      // `savings` (goal money) is excluded from spendable balances
      continue;
    }

    const balance = toFinanceNumber(account.balance);
    accountsSum += kind === "asset" ? balance : -Math.abs(balance);
    includedAccountsCount++;
  }
  const accountsTotal = roundCurrency(accountsSum);

  const anchorDate = findSafeToSpendAnchor(input.accounts, currency);
  const anchorIso = anchorDate ? anchorDate.toISOString() : null;

  let sinceUpdateSum = 0;
  if (anchorDate) {
    const anchorMs = anchorDate.getTime();
    for (const tx of input.transactionsSinceAnchor) {
      const occurredAt = parseDateOrNull(tx.occurredAt);
      if (!occurredAt || occurredAt.getTime() <= anchorMs) {
        continue;
      }

      const txCurrency = normalizeCurrencyCode(tx.currency, currency);
      if (txCurrency !== currency) {
        skipped.otherCurrencyTransactions++;
        continue;
      }

      const amount = toFinanceNumber(tx.amount);
      if (tx.kind === "income") {
        sinceUpdateSum += amount;
      } else if (tx.kind === "expense" || tx.kind === "saving") {
        sinceUpdateSum -= amount;
      }
      // `transfer` moves money between own accounts and is ignored
    }
  }
  const sinceUpdateNet = roundCurrency(sinceUpdateSum);
  const availableTotal = roundCurrency(accountsTotal + sinceUpdateNet);

  const today = formatDateKeyInTimezone(now, timeZone);
  const { todayStart, nextPayday, paydayStart, daysUntilPayday } = resolvePaydayWindow(
    today,
    paydayDayOfMonth,
    timeZone,
  );
  const todayStartMs = todayStart?.getTime() ?? null;
  const paydayStartMs = paydayStart?.getTime() ?? null;

  const dueSubscriptions: SafeToSpendSubscriptionItem[] = [];
  let subscriptionsSum = 0;

  for (const sub of input.subscriptions) {
    const subCurrency = normalizeCurrencyCode(sub.currency, currency);
    if (subCurrency !== currency) {
      skipped.otherCurrencySubscriptions++;
      continue;
    }

    const dueDate = parseBillingDateOrNull(sub.dueDate);
    if (!dueDate) {
      skipped.undatedSubscriptions++;
      continue;
    }

    if (todayStartMs === null || paydayStartMs === null) {
      continue;
    }

    const period = normalizeRecurrenceRule(sub.recurringRule);
    let occurrences = 0;
    let firstDueInWindow: Date | null = null;

    if (!period) {
      const dueMs = dueDate.getTime();
      if (dueMs >= todayStartMs && dueMs < paydayStartMs) {
        occurrences = 1;
        firstDueInWindow = dueDate;
      }
    } else {
      let current = dueDate;
      let steps = 0;
      while (current.getTime() < paydayStartMs && steps < MAX_SUBSCRIPTION_OCCURRENCE_STEPS) {
        if (current.getTime() >= todayStartMs) {
          occurrences++;
          if (!firstDueInWindow) {
            firstDueInWindow = current;
          }
        }
        current = stepRecurrenceDate(current, period);
        steps++;
      }
    }

    if (occurrences > 0 && firstDueInWindow) {
      const amount = toFinanceNumber(sub.amount);
      const dueBeforePayday = roundCurrency(occurrences * amount);
      subscriptionsSum += dueBeforePayday;
      dueSubscriptions.push({
        id: sub.id,
        title: sub.title,
        category: sub.category,
        amount,
        recurringRule: sub.recurringRule,
        occurrences,
        dueBeforePayday,
        nextDueDate: firstDueInWindow.toISOString(),
      });
    }
  }

  const installmentItems: SafeToSpendInstallmentItem[] = [];
  let installmentsSum = 0;

  for (const inst of input.installments) {
    const instCurrency = normalizeCurrencyCode(inst.currency, currency);
    if (instCurrency !== currency) {
      skipped.otherCurrencyInstallments++;
      continue;
    }

    const months = Math.max(0, Math.floor(toFinanceNumber(inst.months)));
    const monthlyAmount = toFinanceNumber(inst.monthlyAmount);
    const remainingAmount = toFinanceNumber(inst.remainingAmount);
    const fee = toFinanceNumber(inst.fee);
    const obligationTotal = toFinanceNumber(inst.obligationTotal);

    const periodsDue = paydayStart ? countInstallmentPeriodsDueBefore(inst, paydayStart) : 0;

    const dueBeforePayday = Math.min(remainingAmount, roundCurrency(periodsDue * monthlyAmount));
    installmentsSum += dueBeforePayday;
    installmentItems.push({
      id: inst.id,
      title: inst.title,
      provider: inst.provider ?? null,
      monthlyAmount,
      periodsDue,
      dueBeforePayday,
      obligationTotal,
      fee,
      remainingAmount,
      months,
    });
  }

  const commitmentsTotal = roundCurrency(subscriptionsSum + installmentsSum);
  const essentialsTotal =
    daysUntilPayday !== null ? roundCurrency(essentialsPerDay * daysUntilPayday) : 0;

  const rawPurchase =
    input.purchaseAmount !== undefined && input.purchaseAmount !== null
      ? toFinanceNumber(input.purchaseAmount)
      : null;
  const purchaseAmount =
    rawPurchase !== null && rawPurchase > 0 ? roundCurrency(rawPurchase) : null;

  const missing: SafeToSpendMissingField[] = [];
  if (paydayDayOfMonth === null) missing.push("payday");
  if (includedAccountsCount === 0) missing.push("accounts");

  const settings: SafeToSpendSettings = {
    paydayDayOfMonth,
    essentialsPerDay,
    minimumBuffer,
  };

  const baseResult = {
    missing,
    currency,
    today,
    nextPayday,
    daysUntilPayday,
    available: {
      accountsTotal,
      sinceUpdateNet,
      total: availableTotal,
      anchor: anchorIso,
    },
    commitments: {
      subscriptions: dueSubscriptions,
      installments: installmentItems,
      total: commitmentsTotal,
    },
    essentials: {
      perDay: essentialsPerDay,
      total: essentialsTotal,
    },
    minimumBuffer,
    purchaseAmount,
    settings,
    skipped,
  };

  if (missing.length > 0 || daysUntilPayday === null) {
    return {
      status: "needs_setup",
      ...baseResult,
      safeToSpend: null,
      perDay: null,
      afterPurchase: null,
    };
  }

  const safeToSpend = roundCurrency(
    availableTotal - commitmentsTotal - essentialsTotal - minimumBuffer,
  );
  const perDay = roundPerDay(Math.max(0, safeToSpend) / daysUntilPayday, currency);
  const afterPurchase =
    purchaseAmount !== null ? roundCurrency(safeToSpend - purchaseAmount) : null;
  const status = safeToSpend >= 0 ? "ok" : "short";

  return {
    status,
    ...baseResult,
    safeToSpend,
    perDay,
    afterPurchase,
  };
}

/**
 * Format a calm, face-safe Vietnamese summary sentence in "mình – bạn" voice.
 */
export function formatSafeToSpendMessage(result: SafeToSpendResult): string {
  if (result.status === "needs_setup") {
    const needsAccounts = result.missing.includes("accounts");
    const needsPayday = result.missing.includes("payday");
    const neededLabel =
      needsAccounts && needsPayday
        ? "số dư tài khoản và ngày nhận lương"
        : needsAccounts
          ? "số dư tài khoản"
          : "ngày nhận lương";
    return `Mình cần ${neededLabel} để tính số tiền bạn còn tiêu được.`;
  }

  if (result.status === "short") {
    const shortfall = formatCurrency(Math.abs(result.safeToSpend ?? 0), result.currency);
    const base = `Đến kỳ lương, các khoản đã lên lịch cần nhiều hơn số tiền hiện có khoảng ${shortfall}.`;
    if (result.purchaseAmount !== null && result.afterPurchase !== null) {
      const afterAbs = formatCurrency(Math.abs(result.afterPurchase), result.currency);
      return `${base} Nếu thêm món này, phần chênh lệch là khoảng ${afterAbs}. Mình có thể cùng bạn xem lại các khoản này.`;
    }
    return `${base} Mình có thể cùng bạn xem lại các khoản này.`;
  }

  const safeFormatted = formatCurrency(result.safeToSpend ?? 0, result.currency);
  const perDayFormatted = formatCurrency(result.perDay ?? 0, result.currency);
  const paydayLabel = result.nextPayday ? formatDayMonth(result.nextPayday) : "";
  const base = `Bạn còn khoảng ${safeFormatted} cho chi tiêu linh hoạt đến kỳ lương (${paydayLabel}), tương đương ${perDayFormatted}/ngày.`;

  if (result.purchaseAmount !== null && result.afterPurchase !== null) {
    if (result.afterPurchase >= 0) {
      const remainingAfter = formatCurrency(result.afterPurchase, result.currency);
      return `${base} Nếu mua món này, bạn còn ${remainingAfter} đến kỳ lương.`;
    }
    const extraNeeded = formatCurrency(Math.abs(result.afterPurchase), result.currency);
    return `${base} Nếu mua món này, các khoản đến kỳ lương sẽ cần thêm khoảng ${extraNeeded}. Mình có thể cùng bạn xem lại các khoản này.`;
  }

  return base;
}
