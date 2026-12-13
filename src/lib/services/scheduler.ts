import type { PrismaClient } from "@prisma/client";
import { getEffectiveTimezone, getLocalAnchorUtcDate, toStoredDateKey } from "@/lib/ai/timezone";
import { parseJsonObject } from "@/lib/api";
import { db } from "@/lib/db";
import { advanceRecurringDate, normalizeRecurrenceRule } from "@/lib/recurrence";
import { rollOverFinanceFunds } from "@/lib/services/finance-funds";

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
    fundsRolledOver: number;
    tasksUpdated: number;
    habitsEvaluated: number;
  };
}

async function advanceRecurringItems<T extends { id: string; title: string; dueDate: Date | null }>(
  prisma: PrismaClient,
  items: T[],
  now: Date,
  getRawRule: (item: T) => string | null | undefined,
): Promise<string[]> {
  const details: string[] = [];
  for (const item of items) {
    const rule = normalizeRecurrenceRule(getRawRule(item));
    if (!rule) continue;

    const oldDue = item.dueDate ? new Date(item.dueDate) : now;
    const nextDue = advanceRecurringDate(oldDue, rule, now);

    await prisma.item.update({
      where: { id: item.id },
      data: { dueDate: nextDue },
    });
    details.push(`${item.title} → ${nextDue.toISOString().slice(0, 10)}`);
  }
  return details;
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

  const financeDetails = await advanceRecurringItems(prisma, recurringFinances, now, (f) => {
    const meta = parseJsonObject(f.metadata) ?? {};
    return f.recurrenceRule ?? (typeof meta.recurring === "string" ? meta.recurring : null);
  });
  if (financeDetails.length) {
    results.push({ type: "finance", created: financeDetails.length, details: financeDetails });
  }

  // 1b. Carry flexible/seasonal fund balances into the new month (idempotent).
  // A failed rollover must not stop recurring tasks or habits below.
  let fundsRolledOver = 0;
  try {
    fundsRolledOver = await rollOverFinanceFunds(prisma, now, timezone);
  } catch (err) {
    console.error("[scheduler] Fund rollover failed:", err);
  }
  if (fundsRolledOver) {
    results.push({ type: "finance-funds", created: fundsRolledOver, details: [] });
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

  const taskDetails = await advanceRecurringItems(
    prisma,
    recurringTasks,
    now,
    (t) => t.recurrenceRule,
  );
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
      fundsRolledOver,
      tasksUpdated: taskDetails.length,
      habitsEvaluated: habits.length,
    },
  };
}
