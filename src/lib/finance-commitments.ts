import { parseDateOrNull } from "@/lib/dates";
import type { FinanceMetadata } from "@/types/life-os";

export { parseDateOrNull };

/** Maximum absolute amount supported by Prisma `@db.Decimal(14, 2)` finance columns. */
export const MAX_FINANCE_DECIMAL_AMOUNT = 999_999_999_999.99;

export const INSTALLMENT_AMOUNT_PRECISION_ERROR =
  "Installment 'amount' must have at most 2 decimal places.";

/** Whether a numeric amount fits the two-decimal scale of Prisma `@db.Decimal(14, 2)`. */
export function hasLedgerDecimalPrecision(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (Number.isInteger(value)) return true;
  const str = Math.abs(value).toString();
  if (str.includes("e") || str.includes("E")) return false;
  const dot = str.indexOf(".");
  return dot === -1 || str.length - dot - 1 <= 2;
}

export interface FinanceAmountInputConstraints {
  min: string;
  step: string;
  inputMode: "numeric" | "decimal";
}

export function financeAmountInputConstraints(currency: string): FinanceAmountInputConstraints {
  return currency.trim().toUpperCase() === "VND"
    ? { min: "1", step: "1", inputMode: "numeric" }
    : { min: "0.01", step: "0.01", inputMode: "decimal" };
}

export function addUtcMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const totalMonths = year * 12 + month + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

export type FinanceNumericValue = number | string | { toNumber(): number };
export type FinanceNumericInput = FinanceNumericValue | null | undefined;

export function toFinanceNumber(value: FinanceNumericInput): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (
    value &&
    typeof value === "object" &&
    "toNumber" in value &&
    typeof value.toNumber === "function"
  ) {
    const parsed = value.toNumber();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const coerced = Number(value);
  return Number.isFinite(coerced) ? coerced : 0;
}

export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

export function resolveFinanceCurrency(
  meta: FinanceMetadata | null | undefined,
  fallback = "VND",
): string {
  return typeof meta?.currency === "string" && meta.currency.trim()
    ? meta.currency.trim()
    : fallback;
}

export function normalizeFinanceCategory(value: string): string {
  return value.trim().toLowerCase();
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

export function isSubscriptionMeta(meta: FinanceMetadata | null | undefined): boolean {
  if (!meta) return false;
  if (meta.kind === "subscription") return true;
  if (meta.subscription === true && typeof meta.recurring === "string") {
    const normalized = meta.recurring.trim().toLowerCase();
    return normalized.length > 0 && normalized !== "one-time";
  }
  return false;
}

export function isInstallmentMeta(meta: FinanceMetadata | null | undefined): boolean {
  return Boolean(meta && meta.kind === "installment");
}

export function roundForCurrency(value: number, currency = "VND"): number {
  return currency.trim().toUpperCase() === "VND" ? Math.round(value) : roundCurrency(value);
}

export function defaultInstallmentAmount(total: number, months: number, currency = "VND"): number {
  const safeTotal = toFinanceNumber(total);
  const safeMonths = toFinanceNumber(months);
  if (safeTotal <= 0 || safeMonths <= 0) return 0;
  return roundForCurrency(safeTotal / safeMonths, currency);
}

function normalizeInstallmentCounts(
  rawMonths: FinanceNumericInput,
  rawPaidCount: FinanceNumericInput,
): { months: number; paidCount: number } {
  const months = Math.max(0, Math.floor(toFinanceNumber(rawMonths)));
  const paidCount = Math.min(months, Math.max(0, Math.floor(toFinanceNumber(rawPaidCount))));
  return { months, paidCount };
}

/**
 * Parse a billing date or ISO timestamp, normalizing date-only `YYYY-MM-DD` strings to UTC noon
 * so the civil billing day is preserved across UTC-12..UTC+11 while keeping explicit timestamps intact.
 */
export function parseBillingDateOrNull(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  const iso = parseDateInputToIso(value);
  return iso ? new Date(iso) : null;
}

export interface InstallmentState {
  total: number;
  months: number;
  paidCount: number;
  remainingCount: number;
  monthlyAmount: number;
  remainingAmount: number;
  fee: number;
  obligationTotal: number;
  nextDueDate: Date | null;
  finished: boolean;
}

export function installmentState(
  meta: FinanceMetadata | null | undefined,
  startDate?: Date | string | null,
): InstallmentState {
  const total = Math.max(0, toFinanceNumber(meta?.total));
  const { months, paidCount } = normalizeInstallmentCounts(meta?.months, meta?.paidCount);
  const remainingCount = months - paidCount;
  const finished = months === 0 || paidCount >= months;

  const currency = resolveFinanceCurrency(meta);
  const explicitAmount = toFinanceNumber(meta?.amount);
  const defaultAmount = defaultInstallmentAmount(total, months, currency);
  const monthlyAmount = explicitAmount > 0 ? explicitAmount : defaultAmount;
  const isDefaultRoundedAmount = explicitAmount > 0 && explicitAmount === defaultAmount;
  const fee =
    explicitAmount > 0 && months > 0 && !isDefaultRoundedAmount
      ? Math.max(0, roundCurrency(months * explicitAmount - total))
      : 0;
  const obligationTotal = roundCurrency(total + fee);
  const remainingAmount = Math.min(obligationTotal, roundCurrency(remainingCount * monthlyAmount));

  const parsedStart = parseDateOrNull(startDate);
  const nextDueDate = finished || !parsedStart ? null : addUtcMonths(parsedStart, paidCount);

  return {
    total,
    months,
    paidCount,
    remainingCount,
    monthlyAmount,
    remainingAmount,
    fee,
    obligationTotal,
    nextDueDate,
    finished,
  };
}

/**
 * Count remaining unpaid installment periods whose scheduled due date falls strictly before `before`.
 */
export function countInstallmentPeriodsDueBefore(
  inst: {
    months: number;
    paidCount: number;
    startDate?: Date | string | null;
    dueDate?: Date | string | null;
  },
  before: Date,
): number {
  const { months, paidCount } = normalizeInstallmentCounts(inst.months, inst.paidCount);
  const parsedStart = parseBillingDateOrNull(inst.startDate);
  const fallbackDue = parseBillingDateOrNull(inst.dueDate);
  if (!parsedStart && !fallbackDue) {
    return 0;
  }

  const beforeMs = before.getTime();
  let periodsDue = 0;

  for (let j = paidCount; j < months; j++) {
    const due = parsedStart
      ? addUtcMonths(parsedStart, j)
      : addUtcMonths(fallbackDue!, j - paidCount);
    if (due.getTime() >= beforeMs) {
      break;
    }
    periodsDue++;
  }

  return periodsDue;
}

export interface InstallmentItemFields {
  metadata: FinanceMetadata;
  dueDate: Date | null;
  status: "active" | "done";
}

export function buildInstallmentFields(opts: {
  total: number;
  months: number;
  amount?: number;
  currency?: string;
  paidCount?: number;
  provider?: string | null;
  startDate?: Date | string | null;
  existing?: FinanceMetadata | null;
}): InstallmentItemFields {
  const total = Math.max(0, toFinanceNumber(opts.total));
  const { months, paidCount } = normalizeInstallmentCounts(opts.months, opts.paidCount ?? 0);
  const explicitCurrency = typeof opts.currency === "string" ? opts.currency.trim() : "";
  const effectiveCurrency = explicitCurrency || resolveFinanceCurrency(opts.existing);
  const explicitAmount = opts.amount !== undefined ? toFinanceNumber(opts.amount) : 0;
  const amount =
    explicitAmount > 0
      ? explicitAmount
      : defaultInstallmentAmount(total, months, effectiveCurrency);
  const trimmedProvider = typeof opts.provider === "string" ? opts.provider.trim() : "";

  const metadata: FinanceMetadata = {
    ...opts.existing,
    kind: "installment",
    total,
    months,
    amount,
    paidCount,
  };
  if (explicitCurrency) {
    metadata.currency = explicitCurrency;
  } else if (opts.currency !== undefined) {
    delete metadata.currency;
  }
  if (trimmedProvider) {
    metadata.provider = trimmedProvider;
  } else {
    delete metadata.provider;
  }
  delete metadata.recurring;

  const state = installmentState(metadata, opts.startDate);
  return {
    metadata,
    dueDate: state.nextDueDate,
    status: state.finished ? "done" : "active",
  };
}

export function payInstallment(
  meta: FinanceMetadata | null | undefined,
  startDate?: Date | string | null,
): InstallmentItemFields {
  const current = installmentState(meta, startDate);
  if (current.finished) {
    throw new Error("Installment already fully paid.");
  }

  return buildInstallmentFields({
    total: current.total,
    months: current.months,
    amount: current.monthlyAmount,
    currency: meta?.currency,
    paidCount: current.paidCount + 1,
    provider: meta?.provider,
    startDate,
    existing: meta,
  });
}

/** Parse a YYYY-MM-DD date input (at UTC noon) or ISO timestamp into an ISO string. */
export function parseDateInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date.toISOString();
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

const STRICT_ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:([Zz])|([+-])(\d{2}):?(\d{2}))?)?$/;

/**
 * Parse an ISO date or datetime string with strict calendar validation (rejecting impossible
 * dates such as `2026-02-30` or invalid time/offset components instead of normalizing them).
 */
export function parseStrictIsoDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = STRICT_ISO_DATE_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const calendarCheck = new Date(0);
  calendarCheck.setUTCFullYear(year, month - 1, day);
  calendarCheck.setUTCHours(0, 0, 0, 0);
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  if (match[4] === undefined) {
    return calendarCheck;
  }

  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const ms = match[7] !== undefined ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0;

  if (match[8] !== undefined) {
    const utcDate = new Date(0);
    utcDate.setUTCFullYear(year, month - 1, day);
    utcDate.setUTCHours(hour, minute, second, ms);
    return Number.isNaN(utcDate.getTime()) ? null : utcDate;
  }

  if (match[9] !== undefined) {
    const tzHour = Number(match[10]);
    const tzMinute = Number(match[11]);
    if (tzHour > 23 || tzMinute > 59) return null;
    const baseUtc = new Date(0);
    baseUtc.setUTCFullYear(year, month - 1, day);
    baseUtc.setUTCHours(hour, minute, second, ms);
    const offsetSign = match[9] === "+" ? 1 : -1;
    const offsetMs = offsetSign * (tzHour * 60 + tzMinute) * 60_000;
    const result = new Date(baseUtc.getTime() - offsetMs);
    return Number.isNaN(result.getTime()) ? null : result;
  }

  const localDate = new Date(0);
  localDate.setFullYear(year, month - 1, day);
  localDate.setHours(hour, minute, second, ms);
  return Number.isNaN(localDate.getTime()) ? null : localDate;
}

/** Compute the prefilled monthly installment input unless the user already edited it. */
export function nextPrefilledInstallmentAmount(params: {
  total: number;
  months: number;
  currency?: string;
  currentAmountInput: string;
  userEditedAmount: boolean;
}): string {
  if (params.userEditedAmount) return params.currentAmountInput;
  const prefill = defaultInstallmentAmount(params.total, params.months, params.currency);
  return prefill > 0 ? String(prefill) : "";
}

export interface InstallmentFormDraft {
  title: string;
  provider: string;
  total: string;
  months: string;
  amount: string;
  startDate: string;
  paidCount: string;
}

export interface ParsedInstallmentForm {
  title: string;
  provider: string;
  total: number;
  months: number;
  amount: number;
  paidCount: number;
  startDate: string;
}

export function parseFinanceInputNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed.replace(/[,\s]/g, ""));
}

/** Validate and normalize create/edit form inputs for an installment commitment. */
export function parseInstallmentForm(
  draft: InstallmentFormDraft,
  currency = "VND",
  allowDefaultAmount = false,
): { ok: true; value: ParsedInstallmentForm } | { ok: false; error: string } {
  const title = draft.title.trim();
  const provider = draft.provider.trim();
  const total = parseFinanceInputNumber(draft.total);
  const months = parseFinanceInputNumber(draft.months);
  const amount =
    allowDefaultAmount && !draft.amount.trim()
      ? defaultInstallmentAmount(total, months, currency)
      : parseFinanceInputNumber(draft.amount);
  const paidCount = draft.paidCount.trim() ? parseFinanceInputNumber(draft.paidCount) : 0;
  const startDate = parseDateInputToIso(draft.startDate);

  if (!title) return { ok: false, error: "Nhập tên khoản trả góp" };
  if (!Number.isFinite(total) || total <= 0) return { ok: false, error: "Nhập tổng tiền hợp lệ" };
  if (!Number.isInteger(months) || months < 1) {
    return { ok: false, error: "Số tháng phải là số nguyên từ 1 trở lên" };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Nhập số tiền mỗi tháng hợp lệ" };
  }
  if (!hasLedgerDecimalPrecision(amount)) {
    return { ok: false, error: "Số tiền mỗi tháng tối đa 2 chữ số thập phân" };
  }
  if (!Number.isInteger(paidCount) || paidCount < 0 || paidCount > months) {
    return { ok: false, error: `Số kỳ đã trả phải từ 0 đến ${months}` };
  }
  if (!startDate) return { ok: false, error: "Chọn ngày bắt đầu hợp lệ" };

  return {
    ok: true,
    value: { title, provider, total, months, amount, paidCount, startDate },
  };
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

/**
 * Upsert `update` fields for a month budget, shared by direct and approved updates: an omitted
 * type keeps the stored one, and converting to a category budget drops the carried balance.
 */
export function budgetUpdateData<T extends { envelopeType?: string }>(fields: T) {
  return { ...fields, ...(fields.envelopeType === "category" && { carryoverAmount: 0 }) };
}

/** A budget's month balance: a fund's carry-over adds to its limit; category budgets ignore it. */
export function budgetBalance(
  budget: {
    category: string;
    limitAmount: FinanceNumericInput;
    envelopeType?: string;
    carryoverAmount?: FinanceNumericInput;
  },
  spentByCategory: Map<string, number>,
) {
  const limitAmount = toFinanceNumber(budget.limitAmount);
  const isFund = budget.envelopeType !== undefined && budget.envelopeType !== "category";
  const carryoverAmount = isFund ? toFinanceNumber(budget.carryoverAmount ?? 0) : 0;
  const available = roundCurrency(limitAmount + carryoverAmount);
  const spent = spentByCategory.get(normalizeFinanceCategory(budget.category)) ?? 0;
  return {
    limitAmount,
    carryoverAmount,
    available,
    spent,
    remaining: roundCurrency(available - spent),
  };
}
