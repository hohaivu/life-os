import { MAX_FINANCE_DECIMAL_AMOUNT, parseFinanceInputNumber } from "@/lib/finance-commitments";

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

export type VietnameseAmountResult =
  | { confidence: "sure"; amount: number }
  | { confidence: "confirm"; amount: number | null };

const UNIT_SCALE: Record<string, number> = {
  k: 1e3,
  ng: 1e3,
  nghìn: 1e3,
  ngàn: 1e3,
  nghin: 1e3,
  ngan: 1e3,
  tr: 1e6,
  triệu: 1e6,
  trieu: 1e6,
  củ: 1e6,
  cu: 1e6,
  tỷ: 1e9,
  tỉ: 1e9,
  ty: 1e9,
  ti: 1e9,
};
// Longest units first so "trieu" wins over "tr" and "nghin" over "ng".
const UNIT_PATTERN = Object.keys(UNIT_SCALE)
  .sort((a, b) => b.length - a.length)
  .join("|");
const MARKER_RE = /\s?(?:đồng|dong|vnđ|vnd|đ|₫|d)$/u;
const WITH_UNIT_RE = new RegExp(`^(\\d+)(?:[.,](\\d+))?\\s?(${UNIT_PATTERN})(\\d*)$`, "u");
const PLAIN_RE = /^(?:\d+|\d{1,3}([., ])\d{3}(?:\1\d{3})*)$/;

/**
 * Parse one Vietnamese amount expression ("1tr2", "45k", "150.000đ", "2 củ") into whole VND.
 * Returns `confirm` when the input is ambiguous, so the caller asks instead of guessing.
 */
export function parseVietnameseAmount(input: string): VietnameseAmountResult {
  const unsure = { confidence: "confirm", amount: null } as const;
  let s = input.toLowerCase().normalize("NFC").replace(/\s+/gu, " ").trim();
  const hasMarker = MARKER_RE.test(s);
  s = s.replace(MARKER_RE, "");

  let amount: number;
  const unitMatch = WITH_UNIT_RE.exec(s);
  if (unitMatch) {
    const [, whole, decimal, unit, tail] = unitMatch;
    if (decimal !== undefined && (decimal.length > 2 || tail)) return unsure;
    const fraction = decimal ?? tail;
    if (fraction.length > 3) return unsure;
    const scale = UNIT_SCALE[unit];
    // scale / 10^len stays an integer because every scale is >= 1e3 and len <= 3.
    amount =
      Number(whole) * scale + (fraction ? Number(fraction) * (scale / 10 ** fraction.length) : 0);
  } else if (PLAIN_RE.test(s)) {
    amount = Number(s.replace(/[., ]/g, ""));
    if (amount > 0 && amount < 1000 && !hasMarker) return { confidence: "confirm", amount };
  } else {
    return unsure;
  }
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_FINANCE_DECIMAL_AMOUNT)
    return unsure;
  return { confidence: "sure", amount };
}

/** VND accepts "45k" / "1tr2" when the parse is sure; otherwise the plain number parse ("45" = 45). */
export function parseTxAmountInput(raw: string, currency: string): number {
  if (currency === "VND") {
    const parsed = parseVietnameseAmount(raw);
    if (parsed.confidence === "sure") return parsed.amount;
  }
  return parseFinanceInputNumber(raw);
}
