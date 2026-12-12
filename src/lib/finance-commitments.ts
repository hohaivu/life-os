import { addMonths } from "date-fns";
import type { FinanceMetadata } from "@/types/life-os";

export type FinanceNumericInput = number | string | { toNumber(): number } | null | undefined;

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

export function defaultInstallmentAmount(total: number, months: number, currency = "VND"): number {
  const safeTotal = toFinanceNumber(total);
  const safeMonths = toFinanceNumber(months);
  if (safeTotal <= 0 || safeMonths <= 0) return 0;
  const raw = safeTotal / safeMonths;
  return currency.trim().toUpperCase() === "VND" ? Math.round(raw) : roundCurrency(raw);
}

function parseDateOrNull(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface InstallmentState {
  total: number;
  months: number;
  paidCount: number;
  remainingCount: number;
  monthlyAmount: number;
  remainingAmount: number;
  nextDueDate: Date | null;
  finished: boolean;
}

export function installmentState(
  meta: FinanceMetadata | null | undefined,
  startDate?: Date | string | null,
): InstallmentState {
  const total = Math.max(0, toFinanceNumber(meta?.total));
  const months = Math.max(0, Math.floor(toFinanceNumber(meta?.months)));
  const rawPaidCount = Math.floor(toFinanceNumber(meta?.paidCount));
  const paidCount = Math.min(months, Math.max(0, rawPaidCount));
  const remainingCount = months - paidCount;
  const finished = months === 0 || paidCount >= months;

  const currency =
    typeof meta?.currency === "string" && meta.currency.trim() ? meta.currency.trim() : "VND";
  const explicitAmount = toFinanceNumber(meta?.amount);
  const monthlyAmount =
    explicitAmount > 0 ? explicitAmount : defaultInstallmentAmount(total, months, currency);
  const remainingAmount = roundCurrency(remainingCount * monthlyAmount);

  const parsedStart = parseDateOrNull(startDate);
  const nextDueDate = finished || !parsedStart ? null : addMonths(parsedStart, paidCount);

  return {
    total,
    months,
    paidCount,
    remainingCount,
    monthlyAmount,
    remainingAmount,
    nextDueDate,
    finished,
  };
}

export interface PayInstallmentResult {
  metadata: FinanceMetadata;
  dueDate: Date | null;
  status: "active" | "done";
}

export function payInstallment(
  meta: FinanceMetadata | null | undefined,
  startDate?: Date | string | null,
): PayInstallmentResult {
  const current = installmentState(meta, startDate);
  if (current.finished) {
    throw new Error("Installment already fully paid.");
  }

  const nextPaidCount = current.paidCount + 1;
  const metadata: FinanceMetadata = {
    ...meta,
    kind: "installment",
    total: current.total,
    months: current.months,
    amount: current.monthlyAmount,
    paidCount: nextPaidCount,
  };
  delete metadata.recurring;

  const nextState = installmentState(metadata, startDate);

  return {
    metadata,
    dueDate: nextState.nextDueDate,
    status: nextState.finished ? "done" : "active",
  };
}
