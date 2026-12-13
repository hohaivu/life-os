export function normalizeCurrencyCode(value: string | null | undefined, fallback = "VND"): string {
  return value?.trim().toUpperCase() || fallback;
}

/**
 * Format a numeric amount (or numeric string) into a localized currency string.
 * Defaults to VND with 0 fraction digits; safely falls back to 0 on invalid/NaN input.
 */
export function formatCurrency(amount: number | string, currency = "VND"): string {
  const code = normalizeCurrencyCode(currency);
  const parsed = typeof amount === "string" ? Number(amount.trim()) : amount;
  const safeAmount = typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;

  const isVnd = code === "VND";
  const locale = isVnd ? "vi-VN" : "en-US";

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: isVnd ? 0 : 2,
      maximumFractionDigits: isVnd ? 0 : 2,
    }).format(safeAmount);
  } catch {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(safeAmount);
  }
}
