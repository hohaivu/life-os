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

export function fmtDate(d: string | Date | null | undefined, fmt = "MMM d") {
  if (!d) return "";
  const date = typeof d === "string" ? parseISO(d) : d;
  if (isNaN(date.getTime())) return "";
  return format(date, fmt);
}

export function fmtRelative(d: string | Date | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" ? parseISO(d) : d;
  if (isNaN(date.getTime())) return "";
  return formatDistanceToNow(date, { addSuffix: true });
}

export function smartDate(d: string | Date | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" ? parseISO(d) : d;
  if (isNaN(date.getTime())) return "";
  if (isToday(date)) return "Today";
  if (isTomorrow(date)) return "Tomorrow";
  if (isYesterday(date)) return "Yesterday";
  if (isThisWeek(date)) return format(date, "EEEE");
  const diff = differenceInCalendarDays(date, new Date());
  if (diff > 0 && diff < 30) return `In ${diff} days`;
  if (diff < 0 && diff > -30) return `${Math.abs(diff)} days ago`;
  return format(date, "MMM d");
}

export function dateColor(d: string | Date | null | undefined): string {
  if (!d) return "";
  const date = typeof d === "string" ? parseISO(d) : d;
  if (isNaN(date.getTime())) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diff = differenceInCalendarDays(target, today);
  if (diff < 0) return "text-rose-500";
  if (diff === 0) return "text-amber-500";
  if (diff <= 2) return "text-orange-500";
  return "text-muted-foreground";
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
  if (!d) return "";
  const date = typeof d === "string" ? parseISO(d) : d;
  if (isNaN(date.getTime())) return "";
  return format(date, "yyyy-MM-dd'T'HH:mm");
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
