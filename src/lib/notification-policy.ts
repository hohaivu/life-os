export const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export type NotificationGroup = "consequence" | "voluntary" | "suggestion" | "info";

export interface QuietHoursWindow {
  start: string;
  end: string;
}

export interface NotificationPrefs {
  voluntary: boolean;
  suggestion: boolean;
  info: boolean;
  quietMode: boolean;
  quietHours: QuietHoursWindow | null;
}

export type NotificationSkipReason = "group_off" | "quiet_mode" | "quiet_hours";

export type ShouldSendResult = { send: true } | { send: false; reason: NotificationSkipReason };

export const DEFAULT_QUIET_HOURS: QuietHoursWindow = {
  start: "22:00",
  end: "07:00",
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  voluntary: true,
  suggestion: true,
  info: true,
  quietMode: false,
  quietHours: { ...DEFAULT_QUIET_HOURS },
};

export type NotificationCronJob = "morning" | "midday" | "evening" | "weekly" | "reminders";

export const JOB_GROUP: Record<NotificationCronJob, NotificationGroup> = {
  reminders: "consequence",
  midday: "voluntary",
  evening: "suggestion",
  morning: "info",
  weekly: "info",
};

/**
 * Type guard verifying whether a cron job name maps to a notification group.
 */
export function isNotificationCronJob(job: string): job is NotificationCronJob {
  return Object.hasOwn(JOB_GROUP, job);
}

/**
 * Resolves partial or missing notification preferences with defaults while preserving explicit `quietHours: null`.
 */
export function resolveNotificationPrefs(
  prefs?: Partial<NotificationPrefs> | null,
): NotificationPrefs {
  const quietHours =
    prefs?.quietHours === undefined
      ? { ...DEFAULT_QUIET_HOURS }
      : prefs.quietHours === null
        ? null
        : { start: prefs.quietHours.start, end: prefs.quietHours.end };

  return {
    voluntary: prefs?.voluntary ?? DEFAULT_NOTIFICATION_PREFS.voluntary,
    suggestion: prefs?.suggestion ?? DEFAULT_NOTIFICATION_PREFS.suggestion,
    info: prefs?.info ?? DEFAULT_NOTIFICATION_PREFS.info,
    quietMode: prefs?.quietMode ?? DEFAULT_NOTIFICATION_PREFS.quietMode,
    quietHours,
  };
}

function parseHhmmToMinutes(hhmm: string): number | null {
  if (!HHMM_REGEX.test(hhmm)) return null;
  const [hoursStr, minutesStr] = hhmm.split(":");
  return Number(hoursStr) * 60 + Number(minutesStr);
}

const timeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function createTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function getTimeFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = timeFormatterCache.get(timezone);
  if (cached) return cached;

  try {
    const formatter = createTimeFormatter(timezone);
    timeFormatterCache.set(timezone, formatter);
    return formatter;
  } catch {
    const utc = timeFormatterCache.get("UTC") ?? createTimeFormatter("UTC");
    timeFormatterCache.set("UTC", utc);
    return utc;
  }
}

function getLocalMinutesInTimezone(now: Date, timezone: string): number {
  const parts = getTimeFormatter(timezone).formatToParts(now);

  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === "hour") {
      const parsed = Number(part.value);
      hour = parsed === 24 ? 0 : parsed;
    } else if (part.type === "minute") {
      minute = Number(part.value);
    }
  }
  return hour * 60 + minute;
}

function isInQuietHours(now: Date, timezone: string, quietHours: QuietHoursWindow | null): boolean {
  if (quietHours === null) return false;
  const startMin = parseHhmmToMinutes(quietHours.start);
  const endMin = parseHhmmToMinutes(quietHours.end);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  const nowMin = getLocalMinutesInTimezone(now, timezone);
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

/**
 * Deterministic notification gate: consequence notifications always send;
 * groups 2–4 respect Quiet mode, their group switch, and quiet hours `[start, end)` in the user's timezone.
 */
export function shouldSend(
  prefs: Partial<NotificationPrefs> | null | undefined,
  group: NotificationGroup,
  now: Date,
  timezone: string,
): ShouldSendResult {
  if (group === "consequence") {
    return { send: true };
  }

  const resolved = resolveNotificationPrefs(prefs);
  if (resolved.quietMode) {
    return { send: false, reason: "quiet_mode" };
  }
  if (!resolved[group]) {
    return { send: false, reason: "group_off" };
  }
  if (isInQuietHours(now, timezone, resolved.quietHours)) {
    return { send: false, reason: "quiet_hours" };
  }

  return { send: true };
}
