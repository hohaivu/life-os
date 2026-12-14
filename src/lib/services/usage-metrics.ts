import type { PrismaClient } from "@prisma/client";
import { dateKeyToStoredDate, formatDateKeyInTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";
import { ENTRY_SURFACES, UPKEEP_SURFACES } from "@/lib/validators";
import type { EntrySurface, UpkeepSurface } from "@/lib/validators";
import type { SystemCostDTO } from "@/types/life-os";

const DAY_MS = 86_400_000;

/**
 * Timestamps of explicit user actions, newest first per source. The one list of activity
 * sources, shared by Clean Slate (`latestOnly`) and time-to-resume (`since`).
 * Intentionally ignores `Item.updatedAt` because background scheduler runs mutate it.
 */
export async function getActivityTimestamps(
  prisma: PrismaClient = db,
  opts: { since?: Date; latestOnly?: boolean } = {},
): Promise<Date[]> {
  const take = opts.latestOnly ? 1 : undefined;
  const since = opts.since ? { gte: opts.since } : undefined;
  const [created, completed, habitLogs, userMessages, checkIns] = await Promise.all([
    prisma.item.findMany({
      where: { createdAt: since },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
      take,
    }),
    prisma.item.findMany({
      where: { completedAt: { not: null, ...since } },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
      take,
    }),
    prisma.habitLog.findMany({
      where: { createdAt: since },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
      take,
    }),
    prisma.agentMessage.findMany({
      where: { role: "user", createdAt: since },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
      take,
    }),
    prisma.checkIn.findMany({
      where: { createdAt: since },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
      take,
    }),
  ]);
  return [
    ...created.map((r) => r.createdAt),
    ...completed.map((r) => r.completedAt),
    ...habitLogs.map((r) => r.createdAt),
    ...userMessages.map((r) => r.createdAt),
    ...checkIns.map((r) => r.createdAt),
  ].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
}

function dayNumber(key: string): number {
  return dateKeyToStoredDate(key).getTime() / DAY_MS;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export async function getSystemCost(
  prisma: PrismaClient,
  now: Date,
  timezone: string,
): Promise<SystemCostDTO> {
  const daysAgo = (n: number) => new Date(now.getTime() - n * DAY_MS);
  const [upkeepRows, entryRows, activity] = await Promise.all([
    prisma.usageEvent.findMany({
      where: {
        kind: "upkeep",
        surface: { in: [...UPKEEP_SURFACES] },
        createdAt: { gte: daysAgo(7) },
      },
      select: { surface: true, durationMs: true },
    }),
    prisma.usageEvent.findMany({
      where: {
        kind: { in: ["entry_saved", "entry_abandoned"] },
        // A surface retired from the enum drops out instead of breaking the card.
        surface: { in: [...ENTRY_SURFACES] },
        createdAt: { gte: daysAgo(30) },
      },
      select: { kind: true, surface: true },
    }),
    getActivityTimestamps(prisma, { since: daysAgo(90) }),
  ]);

  const upkeepMs = Object.fromEntries(UPKEEP_SURFACES.map((s) => [s, 0])) as Record<
    UpkeepSurface,
    number
  >;
  for (const row of upkeepRows) upkeepMs[row.surface as UpkeepSurface] += row.durationMs ?? 0;
  const minutes = Object.fromEntries(
    UPKEEP_SURFACES.map((s) => [s, Math.round(upkeepMs[s] / 60_000)]),
  ) as SystemCostDTO["upkeep7d"]["minutes"];
  // Total is the sum of the rounded rows so the card's numbers add up.
  const totalMinutes = UPKEEP_SURFACES.reduce((sum, s) => sum + minutes[s], 0);

  const bySurface = Object.fromEntries(
    ENTRY_SURFACES.map((s) => [s, { abandoned: 0, started: 0 }]),
  ) as SystemCostDTO["abandonment30d"]["bySurface"];
  for (const row of entryRows) {
    const counts = bySurface[row.surface as EntrySurface];
    counts.started += 1;
    if (row.kind === "entry_abandoned") counts.abandoned += 1;
  }
  const abandoned = ENTRY_SURFACES.reduce((sum, s) => sum + bySurface[s].abandoned, 0);
  const started = ENTRY_SURFACES.reduce((sum, s) => sum + bySurface[s].started, 0);

  const activeDays = [
    ...new Set(activity.map((d) => dayNumber(formatDateKeyInTimezone(d, timezone)))),
  ].sort((a, b) => a - b);
  // A gap of 1 is consecutive days; 2 or more means at least one whole day away.
  const absences = activeDays
    .slice(1)
    .map((d, i) => d - activeDays[i])
    .filter((gap) => gap >= 2);
  const lastActive = activeDays.at(-1);

  return {
    upkeep7d: { minutes, totalMinutes },
    abandonment30d: {
      abandoned,
      started,
      rate: started === 0 ? null : abandoned / started,
      bySurface,
    },
    timeToResume: {
      daysSinceLastActive:
        lastActive === undefined
          ? null
          : dayNumber(formatDateKeyInTimezone(now, timezone)) - lastActive,
      lastResumeDays: absences.at(-1) ?? null,
      medianResumeDays: median(absences),
      resumeCount: absences.length,
    },
  };
}
