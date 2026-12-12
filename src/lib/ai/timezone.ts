const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";

export function getEffectiveTimezone(preferred?: string | null): string {
  const candidate = preferred?.trim() || process.env.USER_TIMEZONE?.trim() || DEFAULT_TIMEZONE;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Returns YYYY-MM-DD in the given IANA timezone.
 */
export function formatDateKeyInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Returns YYYY-MM in the given IANA timezone.
 */
export function formatMonthKeyInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): string {
  return formatDateKeyInTimezone(date, timeZone).slice(0, 7);
}

/**
 * Returns Monday YYYY-MM-DD of the ISO week containing `date` in `timeZone`.
 */
export function formatWeekKeyInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): string {
  const localDateKey = formatDateKeyInTimezone(date, timeZone);
  const utcDate = new Date(`${localDateKey}T00:00:00.000Z`);
  const day = utcDate.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  utcDate.setUTCDate(utcDate.getUTCDate() + diffToMonday);
  return utcDate.toISOString().slice(0, 10);
}

/**
 * Computes UTC start/end instants corresponding to the calendar day `YYYY-MM-DD` in `timeZone`.
 */
export function getDayBoundsInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): { dateKey: string; start: Date; end: Date } {
  const dateKey = formatDateKeyInTimezone(date, timeZone);
  const approxMidnight = new Date(`${dateKey}T00:00:00.000Z`);
  const offsetMs = getTimezoneOffsetMs(approxMidnight, timeZone);
  const start = new Date(approxMidnight.getTime() - offsetMs);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { dateKey, start, end };
}

function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  return asUtc - date.getTime();
}

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function getMonthStartInstant(monthKey: string, timeZone: string): Date {
  const approxMidnight = new Date(`${monthKey}-01T00:00:00.000Z`);
  const firstOffsetMs = getTimezoneOffsetMs(approxMidnight, timeZone);
  const candidate = new Date(approxMidnight.getTime() - firstOffsetMs);
  const refinedOffsetMs = getTimezoneOffsetMs(candidate, timeZone);
  return refinedOffsetMs === firstOffsetMs
    ? candidate
    : new Date(approxMidnight.getTime() - refinedOffsetMs);
}

/**
 * Computes UTC [start, end) instants for calendar month `YYYY-MM` in `timeZone`.
 * `start` is local 00:00 on day 1 of that month; `end` is local 00:00 on day 1 of the next month (exclusive).
 */
export function getMonthBoundsInTimezone(
  monthKey: string,
  timeZone = getEffectiveTimezone(),
): { start: Date; end: Date } {
  const normalizedKey = monthKey.trim();
  const match = MONTH_KEY_RE.exec(normalizedKey);
  if (!match) {
    throw new RangeError(`Invalid month key: ${monthKey}`);
  }

  const effectiveTimeZone = getEffectiveTimezone(timeZone);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthKey = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;

  return {
    start: getMonthStartInstant(normalizedKey, effectiveTimeZone),
    end: getMonthStartInstant(nextMonthKey, effectiveTimeZone),
  };
}
