import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";

type FocusClient = Pick<typeof db, "focusSession">;

// Insert and totals read share one transaction: a failed read rolls back the insert,
// so a client retry after an error cannot store the same completion twice.
export function recordFocusSession(
  input: { itemId?: string | null; durationMinutes: number },
  timezone: string,
  now = new Date(),
) {
  return db.$transaction(async (tx) => {
    await tx.focusSession.create({
      data: {
        itemId: input.itemId ?? null,
        durationMinutes: input.durationMinutes,
        // shortcut: startedAt ignores paused time, track a real start if pauses ever matter
        startedAt: new Date(now.getTime() - input.durationMinutes * 60_000),
        endedAt: now,
      },
    });
    return getTodayFocusStats(timezone, now, tx);
  });
}

export async function getTodayFocusStats(
  timezone: string,
  now = new Date(),
  client: FocusClient = db,
) {
  const { start, nextStart } = getDayBoundsInTimezone(now, timezone);
  const agg = await client.focusSession.aggregate({
    where: { startedAt: { gte: start, lt: nextStart } },
    _count: true,
    _sum: { durationMinutes: true },
  });
  return { sessions: agg._count, minutes: agg._sum.durationMinutes ?? 0 };
}
