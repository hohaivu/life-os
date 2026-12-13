const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
const IANA_TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+\-/]*$/;
const VALID_TIMEZONE_CACHE = new Set<string>();

export function isValidIanaTimezone(timeZone: string): boolean {
  if (!IANA_TIMEZONE_RE.test(timeZone)) {
    return false;
  }
  if (VALID_TIMEZONE_CACHE.has(timeZone)) {
    return true;
  }
  try {
    Intl.DateTimeFormat("en-US", { timeZone });
    VALID_TIMEZONE_CACHE.add(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function getEffectiveTimezone(preferred?: string | null): string {
  const envTimezone =
    typeof process !== "undefined" ? process.env.USER_TIMEZONE?.trim() : undefined;
  const candidate = preferred?.trim() || envTimezone || DEFAULT_TIMEZONE;
  return isValidIanaTimezone(candidate) ? candidate : DEFAULT_TIMEZONE;
}

/**
 * Convert a persisted HabitLog `date` (stored as UTC midnight `YYYY-MM-DDT00:00:00.000Z`)
 * back to its `YYYY-MM-DD` date key without timezone shifting.
 */
export function toStoredDateKey(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Convert a `YYYY-MM-DD` habit day key to its stored UTC midnight `Date`
 * (`YYYY-MM-DDT00:00:00.000Z`), independent of server process timezone.
 */
export function dateKeyToStoredDate(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

/**
 * Anchor the user's local calendar day (`YYYY-MM-DD`) to UTC midnight so
 * HabitLog queries and 7-day consistency windows align with stored UTC date keys.
 */
export function getLocalAnchorUtcDate(
  now: Date,
  timezone: string,
): { todayKey: string; todayUtc: Date; sevenDayWindowStartUtc: Date } {
  const todayKey = formatDateKeyInTimezone(now, timezone);
  const todayUtc = dateKeyToStoredDate(todayKey);
  const sevenDayWindowStartUtc = new Date(todayUtc.getTime() - 6 * 86400_000);
  return { todayKey, todayUtc, sevenDayWindowStartUtc };
}

function formatFourDigitYear(year: number): string {
  return year < 0 ? `-${String(Math.abs(year)).padStart(4, "0")}` : String(year).padStart(4, "0");
}

/**
 * Returns YYYY-MM-DD in the given IANA timezone, preserving four-digit years.
 */
export function formatDateKeyInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): string {
  const { year, month, day } = getLocalDateTimeParts(date.getTime(), timeZone);
  return `${formatFourDigitYear(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Returns HH:mm (24-hour, 00:00..23:59) in the given IANA timezone.
 */
export function formatTimeInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): string {
  const { hour, minute } = getLocalDateTimeParts(date.getTime(), timeZone);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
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
  const utcDate = dateKeyToStoredDate(localDateKey);
  const day = utcDate.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  utcDate.setUTCDate(utcDate.getUTCDate() + diffToMonday);
  return utcDate.toISOString().slice(0, 10);
}

/**
 * Computes UTC start/end/nextStart instants corresponding to the calendar day `YYYY-MM-DD` in `timeZone`.
 */
export function getDayBoundsInTimezone(
  date: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): { dateKey: string; start: Date; end: Date; nextStart: Date } {
  const { year, month, day } = getLocalDateTimeParts(date.getTime(), timeZone);
  const dateKey = `${formatFourDigitYear(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  const utcToday = new Date(0);
  utcToday.setUTCFullYear(year, month - 1, day);
  utcToday.setUTCHours(0, 0, 0, 0);

  const utcNextDay = new Date(0);
  utcNextDay.setUTCFullYear(year, month - 1, day + 1);
  utcNextDay.setUTCHours(0, 0, 0, 0);

  const start = startOfLocalDateInTimezone(utcToday, timeZone);
  const nextStart = startOfLocalDateInTimezone(utcNextDay, timeZone);
  const end = new Date(nextStart.getTime() - 1);
  return { dateKey, start, end, nextStart };
}

/**
 * Milliseconds from `now` until the next local calendar day (`00:00`) in `timeZone`.
 * Handles DST transitions including 23h/25h days and midnight spring-forward gaps.
 */
export function getMsUntilNextDayInTimezone(
  now: Date = new Date(),
  timeZone = getEffectiveTimezone(),
): number {
  const todayKey = formatDateKeyInTimezone(now, timeZone);
  const nextUtc = dateKeyToStoredDate(todayKey);
  nextUtc.setUTCDate(nextUtc.getUTCDate() + 1);

  const offset1 = getTimezoneOffsetMs(nextUtc, timeZone);
  const firstCandidate = nextUtc.getTime() - offset1;
  const offset2 = getTimezoneOffsetMs(new Date(firstCandidate), timeZone);
  let nextMidnightMs = offset2 !== offset1 ? nextUtc.getTime() - offset2 : firstCandidate;

  if (formatDateKeyInTimezone(new Date(nextMidnightMs), timeZone) === todayKey) {
    nextMidnightMs = firstCandidate;
  }

  const delay = nextMidnightMs - now.getTime();
  return delay > 0 ? delay : 1000;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const LOCAL_PARTS_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getLocalPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = LOCAL_PARTS_FORMATTER_CACHE.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      era: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    LOCAL_PARTS_FORMATTER_CACHE.set(timeZone, formatter);
  }
  return formatter;
}

function makeUtcTimestamp(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function getLocalDateTimeParts(ms: number, timeZone: string): LocalDateTimeParts {
  const parts = getLocalPartsFormatter(timeZone).formatToParts(ms);
  let era = "AD";
  let rawYear = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const p of parts) {
    switch (p.type) {
      case "era":
        era = p.value;
        break;
      case "year":
        rawYear = Number(p.value);
        break;
      case "month":
        month = Number(p.value);
        break;
      case "day":
        day = Number(p.value);
        break;
      case "hour":
        hour = Number(p.value);
        break;
      case "minute":
        minute = Number(p.value);
        break;
      case "second":
        second = Number(p.value);
        break;
    }
  }

  // Astronomical year numbering: 1 BC -> 0, 2 BC -> -1, matching Date#setUTCFullYear.
  const year = era.toUpperCase().startsWith("B") ? 1 - rawYear : rawYear;
  return { year, month, day, hour: hour === 24 ? 0 : hour, minute, second };
}

function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  const wholeSecondMs = Math.floor(date.getTime() / 1000) * 1000;
  const parts = getLocalDateTimeParts(wholeSecondMs, timeZone);
  const asUtc = makeUtcTimestamp(
    parts.year,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - wholeSecondMs;
}

const WALL_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/**
 * Interprets a local wall-clock timestamp (`YYYY-MM-DDTHH:mm[:ss[.SSS]]`) in `timeZone`
 * and returns the corresponding UTC instant.
 */
export function zonedWallTimeToUtc(local: string, timeZone: string): Date {
  const trimmed = local.trim();
  const match = WALL_TIME_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid local wall time: "${local}"`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, "0")) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`Invalid local wall time: "${local}"`);
  }

  const approxWallDate = new Date(0);
  approxWallDate.setUTCFullYear(year, month - 1, day);
  approxWallDate.setUTCHours(hour, minute, second, ms);
  if (
    Number.isNaN(approxWallDate.getTime()) ||
    approxWallDate.getUTCFullYear() !== year ||
    approxWallDate.getUTCMonth() !== month - 1 ||
    approxWallDate.getUTCDate() !== day
  ) {
    throw new Error(`Invalid local wall time: "${local}"`);
  }

  return wallDateToUtcInTimezone(approxWallDate, timeZone);
}

/**
 * Converts a UTC-shaped wall-clock Date (`YYYY-MM-DDTHH:mm:ss.SSSZ` encoding local wall fields)
 * into the corresponding UTC instant in `timeZone`, resolving DST transitions iteratively.
 */
export function wallDateToUtcInTimezone(utcShapedWallDate: Date, timeZone: string): Date {
  const ms = utcShapedWallDate.getUTCMilliseconds();
  const approxWholeSec = new Date(utcShapedWallDate.getTime() - ms);

  const offset1 = getTimezoneOffsetMs(approxWholeSec, timeZone);
  const candidate1 = new Date(approxWholeSec.getTime() - offset1);
  const offset2 = getTimezoneOffsetMs(candidate1, timeZone);

  if (offset2 === offset1) {
    return new Date(candidate1.getTime() + ms);
  }

  const candidate2 = new Date(approxWholeSec.getTime() - offset2);
  const offset3 = getTimezoneOffsetMs(candidate2, timeZone);
  if (offset3 === offset2) {
    return new Date(candidate2.getTime() + ms);
  }

  // Nonexistent local time during a spring-forward gap: advance past the skipped transition.
  return new Date(Math.max(candidate1.getTime(), candidate2.getTime()) + ms);
}

/**
 * Resolves the UTC instant of the start of the calendar date encoded in `utcShapedDate`
 * (using its UTC year/month/day fields) in `timeZone`.
 */
export function startOfLocalDateInTimezone(utcShapedDate: Date, timeZone: string): Date {
  return getLocalDateStartInstant(
    utcShapedDate.getUTCFullYear(),
    utcShapedDate.getUTCMonth() + 1,
    utcShapedDate.getUTCDate(),
    timeZone,
  );
}

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_TIMEZONE_OFFSET_SECONDS = 36 * 3600;

function isInOrAfterLocalDate(
  parts: Pick<LocalDateTimeParts, "year" | "month" | "day">,
  targetYear: number,
  targetMonth: number,
  targetDay: number,
): boolean {
  if (parts.year !== targetYear) return parts.year > targetYear;
  if (parts.month !== targetMonth) return parts.month > targetMonth;
  return parts.day >= targetDay;
}

/**
 * Computes the first UTC instant belonging to the local civil date `(year, month, day)` in
 * `timeZone` (local 00:00, the transition instant when midnight is skipped, or the first
 * occurrence when midnight repeats).
 */
export function getLocalDateStartInstant(
  year: number,
  month: number,
  day: number,
  timeZone = getEffectiveTimezone(),
): Date {
  const effectiveTimeZone = getEffectiveTimezone(timeZone);
  const anchorSec = Math.floor(makeUtcTimestamp(year, month, day) / 1000);
  let lo = anchorSec - MAX_TIMEZONE_OFFSET_SECONDS;
  let hi = anchorSec + MAX_TIMEZONE_OFFSET_SECONDS;

  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (
      isInOrAfterLocalDate(getLocalDateTimeParts(mid * 1000, effectiveTimeZone), year, month, day)
    ) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }

  return new Date(hi * 1000);
}

/**
 * Computes UTC [start, end) instants for calendar month `YYYY-MM` in `timeZone`.
 * `start` is the first instant in that civil month (local 00:00 on day 1, the transition instant
 * when local midnight is skipped, or the first occurrence when repeated); `end` is the first
 * instant in the next civil month (exclusive).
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

  return {
    start: getLocalDateStartInstant(year, month, 1, effectiveTimeZone),
    end: getLocalDateStartInstant(nextYear, nextMonth, 1, effectiveTimeZone),
  };
}
