import {
  getEffectiveTimezone,
  startOfLocalDateInTimezone,
  zonedWallTimeToUtc,
} from "@/lib/ai/timezone";
import { isPrismaErrorCode } from "@/lib/api";
import { db } from "@/lib/db";
import { parseStrictIsoDate } from "@/lib/finance-commitments";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXPLICIT_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

/**
 * Parses a reminder timestamp string into a UTC Date.
 * - Explicit `Z` or `±HH:MM` offsets are treated as absolute instants.
 * - Wall-clock timestamps without offsets are interpreted in `timeZone`.
 * - Date-only `YYYY-MM-DD` strings resolve to midnight at the start of that day in `timeZone`.
 */
export function parseRemindAt(input: string, timeZone: string): Date {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error(`Invalid remindAt: "${input}"`);
  }

  const tz = getEffectiveTimezone(timeZone);

  if (DATE_ONLY_RE.test(trimmed)) {
    const parsed = parseStrictIsoDate(trimmed);
    if (!parsed) {
      throw new Error(`Invalid remindAt: "${input}"`);
    }
    return startOfLocalDateInTimezone(parsed, tz);
  }

  if (EXPLICIT_OFFSET_RE.test(trimmed)) {
    const parsed = parseStrictIsoDate(trimmed);
    if (!parsed) {
      throw new Error(`Invalid remindAt: "${input}"`);
    }
    return parsed;
  }

  try {
    return zonedWallTimeToUtc(trimmed, tz);
  } catch {
    throw new Error(`Invalid remindAt: "${input}"`);
  }
}

/** Creates a reminder row attached to an existing Item. */
export async function createReminder(params: { itemId: string; remindAt: Date }) {
  const { itemId, remindAt } = params;
  if (!(remindAt instanceof Date) || Number.isNaN(remindAt.getTime())) {
    throw new Error("Invalid remindAt date");
  }

  const item = await db.item.findUnique({
    where: { id: itemId },
    select: { id: true },
  });
  if (!item) {
    throw new Error("Item not found");
  }

  return db.reminder.create({
    data: { itemId, remindAt },
  });
}

/** Lists reminders ordered chronologically with basic parent item metadata. */
export async function listReminders(
  opts: {
    itemId?: string;
    includeSent?: boolean;
    limit?: number;
  } = {},
) {
  const { itemId, includeSent = false, limit = 50 } = opts;

  return db.reminder.findMany({
    where: {
      ...(itemId !== undefined ? { itemId } : {}),
      ...(includeSent ? {} : { sent: false }),
    },
    orderBy: { remindAt: "asc" },
    take: limit,
    include: {
      item: {
        select: { id: true, title: true, type: true, status: true },
      },
    },
  });
}

/** Hard-deletes a reminder by ID. */
export async function deleteReminder(id: string): Promise<void> {
  try {
    await db.reminder.delete({ where: { id } });
  } catch (err) {
    if (isPrismaErrorCode(err, "P2025")) {
      throw new Error("Reminder not found");
    }
    throw err;
  }
}

/** Finds unsent reminders due by `cutoff` (inclusive by default), ordered chronologically. */
export async function findDueReminders(cutoff: Date, options?: { exclusive?: boolean }) {
  return db.reminder.findMany({
    where: {
      sent: false,
      remindAt: options?.exclusive ? { lt: cutoff } : { lte: cutoff },
    },
    include: { item: true },
    orderBy: { remindAt: "asc" },
    take: 20,
  });
}

/** Marks unsent reminders as sent without modifying already-sent rows. */
export async function markRemindersSent(ids: string[]) {
  if (ids.length === 0) {
    return { count: 0 };
  }
  return db.reminder.updateMany({
    where: { id: { in: ids }, sent: false },
    data: { sent: true, sentAt: new Date() },
  });
}
