import { formatDateKeyInTimezone } from "@/lib/ai/timezone";
import { DEFAULT_CONTACT_CADENCE_DAYS, RELATIONSHIP_CADENCE_DAYS } from "@/lib/constants";
import { db } from "@/lib/db";
import { parseItemMetadata } from "@/lib/services/finance";
import { canonicalizeDomainKey } from "@/lib/services/pending-actions";
import { computeSevenDayConsistency } from "@/lib/services/scheduler";
import type { ItemMetadata } from "@/types/life-os";

export interface LifeItemHabitLogLike {
  date: Date | string;
  value?: number;
  note?: string | null;
}

export interface LifeItemLike {
  id: string;
  type: string;
  title: string;
  content?: string | null;
  status: string;
  priority?: number;
  energy?: number;
  dueDate?: Date | string | null;
  scheduledAt?: Date | string | null;
  timeBlockStart?: Date | string | null;
  timeBlockEnd?: Date | string | null;
  completedAt?: Date | string | null;
  durationMinutes?: number | null;
  rescheduleCount?: number;
  lastSlipReason?: string | null;
  metadata?: string | ItemMetadata | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  domain?: { key: string; name?: string | null } | null;
  project?: { id: string; name: string } | null;
  habitLogs?: LifeItemHabitLogLike[];
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return value;
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as Partial<T>;
}

/**
 * Resolve canonical domain key (life, work, growth, finance) to its Domain ID.
 */
export async function resolveCanonicalDomainId(domainKey?: string | null): Promise<string | null> {
  const canonical = canonicalizeDomainKey(domainKey);
  if (!canonical) return null;
  const domain = await db.domain.findUnique({
    where: { key: canonical },
    select: { id: true },
  });
  return domain?.id ?? null;
}

/**
 * Parse an optional/nullable ISO date string for tool inputs.
 * Returns `undefined` when omitted, `null` when explicitly cleared, or a valid `Date`.
 */
export function parseIsoDateInput(
  value: string | null | undefined,
  fieldName: string,
): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === "") return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date for '${fieldName}': ${value}`);
  }
  return parsed;
}

/**
 * Look up an Item of a specific type by ID or exact case-insensitive title.
 */
export async function findTypedItem(
  type: string,
  opts: {
    id?: string;
    title?: string;
    includeArchived?: boolean;
    includeDomainAndProject?: boolean;
  },
): Promise<LifeItemLike | null> {
  const include = opts.includeDomainAndProject
    ? {
        domain: { select: { key: true, name: true } },
        project: { select: { id: true, name: true } },
      }
    : undefined;

  if (opts.id) {
    const item = await db.item.findUnique({
      where: { id: opts.id },
      ...(include ? { include } : {}),
    });
    if (!item || item.type !== type) return null;
    return item;
  }

  if (opts.title) {
    const normalized = opts.title.trim().toLowerCase();
    const candidates = await db.item.findMany({
      where: {
        type,
        ...(opts.includeArchived ? {} : { status: { not: "archived" } }),
      },
      ...(include ? { include } : {}),
      orderBy: { updatedAt: "desc" },
      take: 100,
    });
    return candidates.find((item) => item.title.trim().toLowerCase() === normalized) ?? null;
  }

  return null;
}

export function buildHabitMetadata(opts: {
  cadence?: string;
  target?: number;
  unit?: string;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const base: ItemMetadata = { ...opts.existing };
  const isCreate = !opts.existing;
  const updates = stripUndefined({
    cadence: opts.cadence ?? (isCreate ? "daily" : undefined),
    target: opts.target ?? (isCreate ? 1 : undefined),
    unit: opts.unit,
  });
  return { ...base, ...updates };
}

export function buildJournalMetadata(opts: {
  mood?: number;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const base: ItemMetadata = { ...opts.existing };
  const updates = stripUndefined({ mood: opts.mood });
  return { ...base, ...updates };
}

export function buildSymptomMetadata(opts: {
  severity?: number;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const base: ItemMetadata = { ...opts.existing };
  const isCreate = !opts.existing;
  const updates = stripUndefined({
    severity: opts.severity ?? (isCreate ? 1 : undefined),
  });
  return { ...base, ...updates };
}

export function buildContactMetadata(opts: {
  relationship?: string;
  birthday?: string;
  lastContact?: string;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const base: ItemMetadata = { ...opts.existing };
  const updates = stripUndefined({
    relationship: opts.relationship,
    birthday: opts.birthday,
    lastContact: opts.lastContact,
  });
  return { ...base, ...updates };
}

/**
 * Compute follow-up cadence and overdue status for a Contact matching the Reconnect widget.
 */
export function computeContactFollowUp(
  meta: ItemMetadata | null,
  now: Date = new Date(),
): {
  cadenceDays: number;
  daysSince: number;
  overdue: boolean;
  dueIn: number;
} {
  const rel = typeof meta?.relationship === "string" ? meta.relationship.trim().toLowerCase() : "";
  const cadenceDays = RELATIONSHIP_CADENCE_DAYS[rel] ?? DEFAULT_CONTACT_CADENCE_DAYS;

  const rawLast = typeof meta?.lastContact === "string" ? meta.lastContact : null;
  const parsedLast = rawLast ? new Date(rawLast) : null;
  const validLast = parsedLast && !Number.isNaN(parsedLast.getTime()) ? parsedLast : null;
  const daysSince = validLast ? Math.floor((now.getTime() - validLast.getTime()) / 86400_000) : 999;

  return {
    cadenceDays,
    daysSince,
    overdue: daysSince >= cadenceDays,
    dueIn: cadenceDays - daysSince,
  };
}

export function serializeHabit(
  item: LifeItemLike,
  opts: {
    habitLogs?: LifeItemHabitLogLike[];
    timezone?: string;
    now?: Date;
  } = {},
) {
  const meta = parseItemMetadata(item.metadata);
  const logs = opts.habitLogs ?? item.habitLogs;
  const now = opts.now ?? new Date();

  const base = {
    id: item.id,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    project: item.project?.name ?? null,
    content: item.content ?? null,
    cadence: typeof meta?.cadence === "string" ? meta.cadence : "daily",
    target: typeof meta?.target === "number" ? meta.target : 1,
    unit: typeof meta?.unit === "string" ? meta.unit : null,
    streak: typeof meta?.streak === "number" ? meta.streak : 0,
  };

  if (!logs) return base;

  const todayKey = opts.timezone ? formatDateKeyInTimezone(now, opts.timezone) : null;
  const doneToday = todayKey
    ? logs.some((l) => {
        const d = l.date instanceof Date ? l.date : new Date(l.date);
        return (
          !Number.isNaN(d.getTime()) && formatDateKeyInTimezone(d, opts.timezone!) === todayKey
        );
      })
    : undefined;

  return {
    ...base,
    ...(doneToday !== undefined ? { doneToday } : {}),
    consistency7d: computeSevenDayConsistency(
      logs.map((l) => l.date),
      now,
    ),
    recentLogs: logs.map((l) => ({
      date: toIsoOrNull(l.date),
      value: l.value ?? 1,
      note: l.note ?? null,
    })),
  };
}

export function serializeJournal(item: LifeItemLike, opts: { includeContent?: boolean } = {}) {
  const meta = parseItemMetadata(item.metadata);
  const contentText = item.content ?? "";
  const trimmed = contentText.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const contentPreview = trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed || null;

  return {
    id: item.id,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    project: item.project?.name ?? null,
    mood: typeof meta?.mood === "number" ? meta.mood : null,
    scheduledAt: toIsoOrNull(item.scheduledAt),
    createdAt: toIsoOrNull(item.createdAt),
    updatedAt: toIsoOrNull(item.updatedAt),
    wordCount,
    contentPreview,
    ...(opts.includeContent ? { content: item.content ?? null } : {}),
  };
}

export function serializeSymptom(item: LifeItemLike) {
  const meta = parseItemMetadata(item.metadata);
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    severity: typeof meta?.severity === "number" ? meta.severity : 1,
    content: item.content ?? null,
    scheduledAt: toIsoOrNull(item.scheduledAt),
    createdAt: toIsoOrNull(item.createdAt),
    updatedAt: toIsoOrNull(item.updatedAt),
  };
}

export function serializeContact(item: LifeItemLike, now: Date = new Date()) {
  const meta = parseItemMetadata(item.metadata);
  const followUp = computeContactFollowUp(meta, now);
  return {
    id: item.id,
    name: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    relationship: typeof meta?.relationship === "string" ? meta.relationship : null,
    birthday: typeof meta?.birthday === "string" ? meta.birthday : null,
    lastContact: typeof meta?.lastContact === "string" ? meta.lastContact : null,
    cadenceDays: followUp.cadenceDays,
    daysSince: followUp.daysSince,
    overdue: followUp.overdue,
    dueIn: followUp.dueIn,
    content: item.content ?? null,
    updatedAt: toIsoOrNull(item.updatedAt),
  };
}

export function serializeTask(item: LifeItemLike) {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    project: item.project?.name ?? null,
    content: item.content ?? null,
    priority: item.priority ?? 0,
    energy: item.energy ?? 0,
    durationMinutes: item.durationMinutes ?? null,
    dueDate: toIsoOrNull(item.dueDate),
    scheduledAt: toIsoOrNull(item.scheduledAt),
    timeBlockStart: toIsoOrNull(item.timeBlockStart),
    timeBlockEnd: toIsoOrNull(item.timeBlockEnd),
    completedAt: toIsoOrNull(item.completedAt),
    rescheduleCount: item.rescheduleCount ?? 0,
    lastSlipReason: item.lastSlipReason ?? null,
    createdAt: toIsoOrNull(item.createdAt),
    updatedAt: toIsoOrNull(item.updatedAt),
  };
}

export function getEffectiveTimestampMs(item: {
  scheduledAt?: Date | string | null;
  createdAt?: Date | string | null;
}): number {
  return toTimestampMs(item.scheduledAt) || toTimestampMs(item.createdAt);
}
