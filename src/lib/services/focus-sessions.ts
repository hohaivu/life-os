import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";

export async function recordFocusSession(
  input: { itemId?: string | null; durationMinutes: number },
  now = new Date(),
) {
  return db.focusSession.create({
    data: {
      itemId: input.itemId ?? null,
      durationMinutes: input.durationMinutes,
      // shortcut: startedAt ignores paused time, track a real start if pauses ever matter
      startedAt: new Date(now.getTime() - input.durationMinutes * 60_000),
      endedAt: now,
    },
  });
}

export async function getTodayFocusStats(timezone: string, now = new Date()) {
  const { start, nextStart } = getDayBoundsInTimezone(now, timezone);
  const agg = await db.focusSession.aggregate({
    where: { startedAt: { gte: start, lt: nextStart } },
    _count: true,
    _sum: { durationMinutes: true },
  });
  return { sessions: agg._count, minutes: agg._sum.durationMinutes ?? 0 };
}
