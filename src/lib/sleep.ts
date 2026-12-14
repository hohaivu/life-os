import { formatTimeInTimezone } from "@/lib/ai/timezone";

export type SleepPhase = "day" | "caffeineLate" | "windDown";

const WIND_DOWN_BEFORE_MIN = 60;
const CAFFEINE_CUTOFF_BEFORE_MIN = 8 * 60;
const WIND_DOWN_AFTER_MIN = 6 * 60;
const MINUTES_PER_DAY = 1440;

function toMinutes(hhmm: string): number {
  const [hour, minute] = hhmm.split(":").map(Number);
  return hour * 60 + minute;
}

/**
 * Sleep phase at `now` in `timezone`, or null when no bedtime is set.
 * P1c's notification gate calls `getSleepPhase(prefs.bedtime, now, getPrefsTimezone(prefs)) === "windDown"` to hold non-consequence messages.
 */
export function getSleepPhase(
  bedtime: string | null | undefined,
  now: Date,
  timezone: string,
): SleepPhase | null {
  if (!bedtime) return null;
  // Minutes elapsed since the caffeine cutoff, wrapped into one day.
  const sinceCutoff =
    (toMinutes(formatTimeInTimezone(now, timezone)) -
      toMinutes(bedtime) +
      CAFFEINE_CUTOFF_BEFORE_MIN +
      MINUTES_PER_DAY) %
    MINUTES_PER_DAY;
  if (sinceCutoff < CAFFEINE_CUTOFF_BEFORE_MIN - WIND_DOWN_BEFORE_MIN) return "caffeineLate";
  if (sinceCutoff < CAFFEINE_CUTOFF_BEFORE_MIN + WIND_DOWN_AFTER_MIN) return "windDown";
  return "day";
}
