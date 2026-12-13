import type { PrismaClient } from "@prisma/client";
import { getEffectiveTimezone, getLocalAnchorUtcDate, toStoredDateKey } from "@/lib/ai/timezone";
import { parseJsonObject } from "@/lib/api";
import { db } from "@/lib/db";
import {
  advanceRecurringDate,
  normalizeRecurrenceRule,
  stepRecurrenceDate,
  type RecurrencePeriod,
} from "@/lib/recurrence";

export { advanceRecurringDate, normalizeRecurrenceRule, stepRecurrenceDate, type RecurrencePeriod };

/**
 * Gentle 7-day habit consistency percentage (0-100) without punitive streak resets.
 * `now` must be the stored-day UTC midnight anchor (e.g. `getLocalAnchorUtcDate(now, timezone).todayUtc`),
 * matching HabitLog's UTC-midnight storage rule.
 */
export function computeSevenDayConsistency(
  logDates: (Date | string)[],
  now: Date = new Date(),
): number {
  const validDays = new Set<string>();
  for (let i = 0; i < 7; i++) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    validDays.add(day.toISOString().slice(0, 10));
  }

  const loggedDays = new Set<string>();
  for (const raw of logDates) {
    const key = toStoredDateKey(raw);
    if (key && validDays.has(key)) {
      loggedDays.add(key);
    }
  }

  return Math.min(100, Math.round((loggedDays.size / 7) * 100));
}

export interface SchedulerResult {
  runAt: string;
  results: { type: string; created: number; details: string[] }[];
  summary: {
    financeUpdated: number;
    tasksUpdated: number;
    habitsEvaluated: number;
  };
}

export async function runScheduler(
  prisma: PrismaClient = db,
  now: Date = new Date(),
  timezone: string = getEffectiveTimezone(),
): Promise<SchedulerResult> {
  const results: { type: string; created: number; details: string[] }[] = [];

  // 1. Recurring finance items past their due date
  const recurringFinances = await prisma.item.findMany({
    where: {
      type: "finance",
      status: "active",
      dueDate: { lt: now },
    },
  });

  const financeDetails: string[] = [];
  for (const f of recurringFinances) {
    const meta = parseJsonObject(f.metadata) ?? {};
    const rule = normalizeRecurrenceRule(
      f.recurrenceRule ?? (typeof meta.recurring === "string" ? meta.recurring : null),
    );
    if (!rule) continue;

    const oldDue = f.dueDate ? new Date(f.dueDate) : now;
    const nextDue = advanceRecurringDate(oldDue, rule, now);

    await prisma.item.update({
      where: { id: f.id },
      data: { dueDate: nextDue },
    });
    financeDetails.push(`${f.title} → ${nextDue.toISOString().slice(0, 10)}`);
  }
  if (financeDetails.length) {
    results.push({ type: "finance", created: financeDetails.length, details: financeDetails });
  }

  // 2. Recurring tasks past their due date
  const recurringTasks = await prisma.item.findMany({
    where: {
      type: "task",
      status: "active",
      dueDate: { lt: now },
      recurrenceRule: { not: null },
    },
  });

  const taskDetails: string[] = [];
  for (const t of recurringTasks) {
    const rule = normalizeRecurrenceRule(t.recurrenceRule);
    if (!rule) continue;

    const oldDue = t.dueDate ? new Date(t.dueDate) : now;
    const nextDue = advanceRecurringDate(oldDue, rule, now);

    await prisma.item.update({
      where: { id: t.id },
      data: { dueDate: nextDue },
    });
    taskDetails.push(`${t.title} → ${nextDue.toISOString().slice(0, 10)}`);
  }
  if (taskDetails.length) {
    results.push({ type: "task", created: taskDetails.length, details: taskDetails });
  }

  // 3. Gentle 7-day habit consistency (never reset streak to 0)
  const { todayUtc, sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);
  const habits = await prisma.item.findMany({
    where: { type: "habit", status: "active" },
    include: {
      habitLogs: { where: { date: { gte: sevenDayWindowStartUtc } }, orderBy: { date: "desc" } },
    },
  });

  const habitDetails: string[] = [];
  for (const h of habits) {
    const meta = parseJsonObject(h.metadata) ?? {};
    const consistency7d = computeSevenDayConsistency(
      h.habitLogs.map((l) => l.date),
      todayUtc,
    );

    if (meta.consistency7d !== consistency7d) {
      await prisma.item.update({
        where: { id: h.id },
        data: { metadata: JSON.stringify({ ...meta, consistency7d }) },
      });
    }
    habitDetails.push(`${h.title}: ${consistency7d}% (7d)`);
  }
  if (habitDetails.length) {
    results.push({
      type: "habit-consistency",
      created: habitDetails.length,
      details: habitDetails,
    });
  }

  return {
    runAt: now.toISOString(),
    results,
    summary: {
      financeUpdated: financeDetails.length,
      tasksUpdated: taskDetails.length,
      habitsEvaluated: habits.length,
    },
  };
}
