import {
  format,
  formatDistanceToNow,
  isToday,
  isTomorrow,
  isYesterday,
  isThisWeek,
  parseISO,
  differenceInCalendarDays,
} from "date-fns";

function parseDate(d: string | Date | null | undefined): Date | null {
  if (!d) return null;
  const date = typeof d === "string" ? parseISO(d) : d;
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtDate(d: string | Date | null | undefined, fmt = "MMM d") {
  const date = parseDate(d);
  return date ? format(date, fmt) : "";
}

export function fmtRelative(d: string | Date | null | undefined) {
  const date = parseDate(d);
  return date ? formatDistanceToNow(date, { addSuffix: true }) : "";
}

export function smartDate(d: string | Date | null | undefined) {
  const date = parseDate(d);
  if (!date) return "";
  if (isToday(date)) return "Today";
  if (isTomorrow(date)) return "Tomorrow";
  if (isYesterday(date)) return "Yesterday";
  if (isThisWeek(date)) return format(date, "EEEE");
  const diff = differenceInCalendarDays(date, new Date());
  if (diff > 0 && diff < 30) return `In ${diff} days`;
  return format(date, "MMM d");
}

export function dateColor(d: string | Date | null | undefined): string {
  const date = parseDate(d);
  if (!date) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diff = differenceInCalendarDays(target, today);
  if (diff === 0) return "text-foreground font-medium";
  return "text-muted-foreground";
}

/**
 * Returns true when `value` falls strictly before the start of today in local time.
 */
export function isPastCalendarDay(
  value: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  const date = parseDate(value);
  if (!date) return false;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return date.getTime() < todayStart;
}

export function toISODate(d: Date) {
  return d.toISOString();
}

export function fromDateInput(v: string): string | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  if (isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

export function toDateInput(d: string | null | undefined): string {
  return fmtDate(d, "yyyy-MM-dd'T'HH:mm");
}

export function toDateOnlyInput(d: string | Date | null | undefined): string {
  return fmtDate(d, "yyyy-MM-dd");
}

export function fromDateOnlyInput(v: string): string | undefined {
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T09:00:00`)
    : new Date(trimmed);
  if (isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

export function todayDateInput(now: Date = new Date()): string {
  return format(now, "yyyy-MM-dd");
}

export function toUtcDateInput(d: string | Date | null | undefined): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function fmtUtcDayMonth(d: string | Date | null | undefined): string {
  const dateKey = toUtcDateInput(d);
  if (!dateKey) return "";
  const [, month, day] = dateKey.split("-");
  return `${day}/${month}`;
}

export function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return value;
}
