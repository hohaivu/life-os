import { addDays, addMonths, addWeeks, addYears } from "date-fns";

export type RecurrencePeriod = "daily" | "weekly" | "monthly" | "yearly";

export function normalizeRecurrenceRule(rule: string | null | undefined): RecurrencePeriod | null {
  if (!rule) return null;
  const normalized = rule.trim().toLowerCase();
  if (!normalized || normalized === "one-time" || normalized === "none") return null;
  if (normalized === "daily" || normalized.includes("freq=daily")) return "daily";
  if (normalized === "weekly" || normalized.includes("freq=weekly")) return "weekly";
  if (normalized === "monthly" || normalized.includes("freq=monthly")) return "monthly";
  if (normalized === "yearly" || normalized === "annual" || normalized.includes("freq=yearly"))
    return "yearly";
  return null;
}

export function stepRecurrenceDate(date: Date, rule: string): Date {
  const period = normalizeRecurrenceRule(rule) ?? "monthly";
  switch (period) {
    case "daily":
      return addDays(date, 1);
    case "weekly":
      return addWeeks(date, 1);
    case "monthly":
      return addMonths(date, 1);
    case "yearly":
      return addYears(date, 1);
  }
}

export function advanceRecurringDate(from: Date, rule: string, now: Date = new Date()): Date {
  let nextDue = new Date(from);
  let iterations = 0;
  while (nextDue <= now && iterations < 1000) {
    nextDue = stepRecurrenceDate(nextDue, rule);
    iterations++;
  }
  return nextDue;
}
