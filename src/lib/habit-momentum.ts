import { dateKeyToStoredDate, toStoredDateKey } from "@/lib/ai/timezone";
import { toHabitLevel, type HabitLevel } from "@/lib/constants";

const DAY_MS = 86_400_000;

/** `days` stored-day keys (`YYYY-MM-DD`) oldest first, ending at `todayKey`. */
export function habitDayKeys(todayKey: string, days = 7): string[] {
  const todayMs = dateKeyToStoredDate(todayKey).getTime();
  return Array.from({ length: days }, (_, i) =>
    new Date(todayMs - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10),
  );
}

/** `days` local days ending at `todayKey` (last index), each the best level logged that day or null. */
export function habitLevelWindow(
  logs: Array<{ date: Date | string; level?: string | null }>,
  todayKey: string,
  days: number,
): Array<HabitLevel | null> {
  const byDay = new Map<string, HabitLevel>();
  for (const log of logs) {
    const key = toStoredDateKey(log.date);
    if (key && byDay.get(key) !== "normal") byDay.set(key, toHabitLevel(log.level));
  }
  return habitDayKeys(todayKey, days).map((key) => byDay.get(key) ?? null);
}

/** Exactly 7 local days ending at `todayKey` (last index). */
export function computeHabitMomentum(
  logs: Array<{ date: Date | string; level?: string | null }>,
  todayKey: string,
): Array<HabitLevel | null> {
  return habitLevelWindow(logs, todayKey, 7);
}
