import type { Prisma } from "@prisma/client";
import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";

export async function recordCheckIn(
  input: { energy: number; valence?: number | null },
  client: Pick<Prisma.TransactionClient, "checkIn"> = db,
) {
  return client.checkIn.create({ data: { energy: input.energy, valence: input.valence ?? null } });
}

/** Newest check-in of the user's local day; earlier days are ignored so stale energy never steers today. */
export async function getTodayCheckIn(timezone: string, now = new Date()) {
  const { start, nextStart } = getDayBoundsInTimezone(now, timezone);
  return db.checkIn.findFirst({
    where: { createdAt: { gte: start, lt: nextStart } },
    orderBy: { createdAt: "desc" },
  });
}
