import { dateKeyToStoredDate, toStoredDateKey } from "@/lib/ai/timezone";

export const HABIT_LEVELS = ["normal", "minimum"] as const;
export type HabitLevel = (typeof HABIT_LEVELS)[number];

const DAY_MS = 86_400_000;

/** `days` local days (default 7) ending at `todayKey` (last index), each the best level logged that day or null. */
export function computeHabitMomentum(
  logs: Array<{ date: Date | string; level?: string | null }>,
  todayKey: string,
  days = 7,
): Array<HabitLevel | null> {
  const byDay = new Map<string, HabitLevel>();
  for (const log of logs) {
    const key = toStoredDateKey(log.date);
    if (!key) continue;
    const level: HabitLevel = log.level === "minimum" ? "minimum" : "normal";
    if (byDay.get(key) !== "normal") byDay.set(key, level);
  }
  const todayMs = dateKeyToStoredDate(todayKey).getTime();
  return Array.from({ length: days }, (_, i) => {
    const key = new Date(todayMs - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    return byDay.get(key) ?? null;
  });
}
