import type { Prisma } from "@prisma/client";
import { mergeDefinedMetadata, parseItemMetadata } from "@/lib/api";
import { parseDateOrNull, toIsoOrNull } from "@/lib/dates";
import {
  dateKeyToStoredDate,
  getEffectiveTimezone,
  getLocalAnchorUtcDate,
  toStoredDateKey,
} from "@/lib/ai/timezone";
export { dateKeyToStoredDate, getLocalAnchorUtcDate, toStoredDateKey } from "@/lib/ai/timezone";
import { DEFAULT_CONTACT_CADENCE_DAYS, RELATIONSHIP_CADENCE_DAYS } from "@/lib/constants";
import { db } from "@/lib/db";
import { canonicalizeDomainKey } from "@/lib/services/pending-actions";
import { getPrefsTimezone, loadStoredPrefs } from "@/lib/services/preferences";
import { computeSevenDayConsistency } from "@/lib/services/scheduler";
import { computeHabitMomentum, type HabitLevel } from "@/lib/habit-momentum";
import type { ItemMetadata } from "@/types/life-os";

export const ITEM_REST_DOMAIN_PROJECT_INCLUDE = {
  domain: true,
  project: { select: { id: true, name: true, color: true } },
} as const;

export const ITEM_REST_INCLUDE = {
  ...ITEM_REST_DOMAIN_PROJECT_INCLUDE,
  tags: { include: { tag: true } },
} as const;

export const DOMAIN_ONLY_INCLUDE = {
  domain: { select: { key: true, name: true } },
} as const;

export const DOMAIN_PROJECT_INCLUDE = {
  ...DOMAIN_ONLY_INCLUDE,
  project: { select: { id: true, name: true } },
} as const;

export const ITEM_DETAIL_INCLUDE = {
  ...DOMAIN_PROJECT_INCLUDE,
  tags: {
    include: {
      tag: { select: { name: true } },
    },
  },
} as const;

export const PROJECT_DETAIL_INCLUDE = {
  ...DOMAIN_ONLY_INCLUDE,
  _count: { select: { items: true } },
} as const;

export interface LifeItemHabitLogLike {
  date: Date | string;
  value?: number;
  note?: string | null;
  level?: string | null;
}

export interface LifeItemLike {
  id: string;
  type: string;
  title: string;
  content?: string | null;
  status: string;
  commitment?: string;
  hardDeadline?: boolean;
  promisedTo?: string | null;
  priority?: number;
  energy?: number;
  dueDate?: Date | string | null;
  startDate?: Date | string | null;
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
  tags?: Array<{ tag: { name: string } }>;
  habitLogs?: LifeItemHabitLogLike[];
}

export interface LifeProjectLike {
  id: string;
  name: string;
  description?: string | null;
  color?: string;
  icon?: string | null;
  status: string;
  progress?: number;
  startDate?: Date | string | null;
  targetDate?: Date | string | null;
  completedAt?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  domain?: { key: string; name?: string | null } | null;
  _count?: { items?: number } | null;
}

function toTimestampMs(value: Date | string | null | undefined): number {
  return parseDateOrNull(value)?.getTime() ?? 0;
}

export function buildItemTextSearchOr(query?: string): Prisma.ItemWhereInput[] | undefined {
  const q = query?.trim();
  if (!q) return undefined;
  return [
    { title: { contains: q, mode: "insensitive" } },
    { content: { contains: q, mode: "insensitive" } },
  ];
}

/**
 * Nullable lookup for an implicit default canonical domain key (e.g. `life` or `finance`).
 * Returns the Domain ID when the row exists, or `null` when absent.
 */
export async function findCanonicalDomainId(domainKey?: string | null): Promise<string | null> {
  const canonical = canonicalizeDomainKey(domainKey);
  if (!canonical) return null;
  const domain = await db.domain.findUnique({
    where: { key: canonical },
    select: { id: true },
  });
  return domain?.id ?? null;
}

/**
 * Resolve an explicit caller-supplied canonical domain key (life, work, growth, finance) to its Domain ID.
 * Throws if no matching Domain row exists so callers never silently write null or drop filters.
 */
export async function requireCanonicalDomainId(domainKey: string): Promise<string> {
  const trimmed = domainKey.trim();
  const canonical = canonicalizeDomainKey(trimmed);
  const domainId = canonical ? await findCanonicalDomainId(canonical) : null;
  if (!domainId) {
    throw new Error(`Unknown domain '${canonical ?? trimmed}': no Domain row with that key`);
  }
  return domainId;
}

/**
 * Resolve an optional caller-supplied canonical domain key (life, work, growth, finance) to its Domain ID.
 * Returns `null` when omitted (`null`/`undefined`); throws if an explicit key has no matching Domain row.
 */
export async function resolveCanonicalDomainId(domainKey?: string | null): Promise<string | null> {
  if (domainKey == null) return null;
  return requireCanonicalDomainId(domainKey);
}

const CONTACT_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].+)?$/;
const PURE_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Strictly validate a contact date (`YYYY-MM-DD` or ISO datetime string) before writing.
 */
export function validateContactDateInput(
  value: string | undefined,
  fieldName: string,
): { raw: string; dateKey: string; timestampMs: number } | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  const match = CONTACT_DATE_PREFIX_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid date for '${fieldName}': ${value}`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    throw new Error(`Invalid date for '${fieldName}': ${value}`);
  }

  if (PURE_DATE_KEY_RE.test(trimmed)) {
    return {
      raw: trimmed,
      dateKey: trimmed,
      timestampMs: utcDate.getTime(),
    };
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date for '${fieldName}': ${value}`);
  }

  return {
    raw: trimmed,
    dateKey: trimmed.slice(0, 10),
    timestampMs: parsed.getTime(),
  };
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
 * Compute the next `completedAt` value for a status transition.
 * Returns `undefined` when `completedAt` should be left unchanged.
 */
export function completedAtForStatus(
  next: string | undefined,
  existing: { status: string; completedAt?: Date | string | null },
): Date | null | undefined {
  if (next === undefined || next === "archived") return undefined;
  if (next === "done") {
    if (existing.status === "done" && existing.completedAt) {
      const parsed = parseDateOrNull(existing.completedAt);
      if (parsed) return parsed;
    }
    return new Date();
  }
  return null;
}

export function normalizeTagNames(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const normalized = raw.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function buildNestedTagCreates(names: string[]): Prisma.TagOnItemCreateWithoutItemInput[] {
  return names.map((name) => ({
    tag: { connectOrCreate: { where: { name }, create: { name } } },
  }));
}

export function buildItemTagsCreate(
  tags: string[] | undefined,
): { create: Prisma.TagOnItemCreateWithoutItemInput[] } | undefined {
  if (!tags?.length) return undefined;
  return { create: buildNestedTagCreates(tags) };
}

export function buildItemTagsReplace(tags: string[] | undefined):
  | {
      deleteMany: Prisma.TagOnItemScalarWhereInput;
      create?: Prisma.TagOnItemCreateWithoutItemInput[];
    }
  | undefined {
  if (tags === undefined) return undefined;
  return tags.length > 0
    ? { deleteMany: {}, create: buildNestedTagCreates(tags) }
    : { deleteMany: {} };
}

/**
 * Look up an Item of a specific type by ID or exact case-insensitive title.
 * Throws if multiple items share the same normalized title.
 */
async function findTypedItem(
  type: string,
  opts: {
    id?: string;
    title?: string;
    includeArchived?: boolean;
    include?: Prisma.ItemInclude;
  },
): Promise<LifeItemLike | null> {
  const { include } = opts;

  if (opts.id) {
    const item = await db.item.findUnique({
      where: { id: opts.id },
      ...(include ? { include } : {}),
    });
    if (!item || item.type !== type) return null;
    return item;
  }

  if (opts.title) {
    const trimmedTitle = opts.title.trim();
    if (!trimmedTitle) return null;
    const normalized = trimmedTitle.toLowerCase();
    const candidates = await db.item.findMany({
      where: {
        type,
        ...(opts.includeArchived ? {} : { status: { not: "archived" } }),
        title: { contains: trimmedTitle, mode: "insensitive" },
      },
      ...(include ? { include } : {}),
      orderBy: { updatedAt: "desc" },
    });
    const matches = candidates.filter((item) => item.title.trim().toLowerCase() === normalized);
    if (matches.length > 1) {
      const ids = matches
        .slice(0, 5)
        .map((m) => m.id)
        .join(", ");
      throw new Error(
        `Multiple ${type} items match title "${trimmedTitle}" (${ids}). Please provide an explicit ID instead.`,
      );
    }
    return matches[0] ?? null;
  }

  return null;
}

export async function requireTypedItem(
  type: string,
  opts: {
    id?: string;
    title?: string;
    includeArchived?: boolean;
    include?: Prisma.ItemInclude;
  },
  notFoundMessage = `${type} item not found.`,
): Promise<LifeItemLike> {
  const item = await findTypedItem(type, opts);
  if (!item) {
    throw new Error(notFoundMessage);
  }
  return item;
}

export async function archiveTypedItem(
  type: string,
  id?: string,
  title?: string,
  beforeArchive?: () => void,
) {
  const existing = await requireTypedItem(type, { id, title });
  beforeArchive?.();
  await db.item.update({
    where: { id: existing.id },
    data: { status: "archived" },
  });
  return existing;
}

/**
 * Look up a Project by ID or exact case-insensitive trimmed name.
 * Throws if multiple projects share the same normalized name.
 */
export async function findProject(opts: {
  id?: string;
  name?: string;
  include?: Prisma.ProjectInclude;
}): Promise<LifeProjectLike | null> {
  const { include } = opts;

  if (opts.id) {
    return (
      (await db.project.findUnique({
        where: { id: opts.id },
        ...(include ? { include } : {}),
      })) ?? null
    );
  }

  if (opts.name) {
    const trimmedName = opts.name.trim();
    if (!trimmedName) return null;
    const normalized = trimmedName.toLowerCase();
    const candidates = await db.project.findMany({
      where: {
        name: { contains: trimmedName, mode: "insensitive" },
      },
      ...(include ? { include } : {}),
      orderBy: { updatedAt: "desc" },
    });
    const matches = candidates.filter(
      (project) => project.name.trim().toLowerCase() === normalized,
    );
    if (matches.length > 1) {
      const ids = matches
        .slice(0, 5)
        .map((m) => m.id)
        .join(", ");
      throw new Error(
        `Multiple projects match name "${trimmedName}" (${ids}). Please provide projectId.`,
      );
    }
    return matches[0] ?? null;
  }

  return null;
}

export function buildHabitMetadata(opts: {
  cadence?: string;
  target?: number;
  unit?: string;
  minLabel?: string;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const isCreate = !opts.existing;
  const meta = mergeDefinedMetadata(opts.existing, {
    cadence: opts.cadence ?? (isCreate ? "daily" : undefined),
    target: opts.target ?? (isCreate ? 1 : undefined),
    unit: opts.unit,
    minLabel: opts.minLabel,
  });
  if (meta.minLabel === "") delete meta.minLabel;
  return meta;
}

export function buildJournalMetadata(opts: {
  mood?: number;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  return mergeDefinedMetadata(opts.existing, { mood: opts.mood });
}

export function buildSymptomMetadata(opts: {
  severity?: number;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  const isCreate = !opts.existing;
  return mergeDefinedMetadata(opts.existing, {
    severity: opts.severity ?? (isCreate ? 1 : undefined),
  });
}

export function buildContactMetadata(opts: {
  relationship?: string;
  birthday?: string;
  lastContact?: string;
  existing?: ItemMetadata | null;
}): ItemMetadata {
  return mergeDefinedMetadata(opts.existing, {
    relationship: opts.relationship,
    birthday: opts.birthday,
    lastContact: opts.lastContact,
  });
}

/**
 * Compute follow-up cadence and overdue status for a Contact matching the Reconnect widget.
 */
function computeContactFollowUp(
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
  const validLast = parseDateOrNull(rawLast);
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
    minLabel: typeof meta?.minLabel === "string" ? meta.minLabel : null,
  };

  if (!logs) return base;

  const anchor = opts.timezone ? getLocalAnchorUtcDate(now, opts.timezone) : null;
  const doneToday = anchor
    ? logs.some((l) => toStoredDateKey(l.date) === anchor.todayKey)
    : undefined;

  return {
    ...base,
    ...(doneToday !== undefined ? { doneToday } : {}),
    ...(anchor ? { momentum7d: computeHabitMomentum(logs, anchor.todayKey) } : {}),
    consistency7d: computeSevenDayConsistency(
      logs.map((l) => l.date),
      anchor ? anchor.todayUtc : now,
    ),
    recentLogs: logs.map((l) => ({
      date: toIsoOrNull(l.date),
      value: l.value ?? 1,
      note: l.note ?? null,
      level: l.level === "minimum" ? "minimum" : "normal",
    })),
  };
}

function habitDayRange(dateKey: string) {
  const dayUtc = dateKeyToStoredDate(dateKey);
  return { dayUtc, nextDayUtc: new Date(dayUtc.getTime() + 86400_000) };
}

/** Log a habit for a day only when that day has no log yet; never deletes (unlike the toggle). */
export async function logHabitForDayKey(
  input: { itemId: string; dateKey: string; value?: number },
  client: Pick<Prisma.TransactionClient, "habitLog"> = db,
) {
  const { dayUtc, nextDayUtc } = habitDayRange(input.dateKey);
  const existing = await client.habitLog.findFirst({
    where: { itemId: input.itemId, date: { gte: dayUtc, lt: nextDayUtc } },
    select: { id: true },
  });
  if (!existing) {
    await client.habitLog.create({
      data: {
        itemId: input.itemId,
        date: dayUtc,
        value: input.value ?? 1,
      },
    });
  }
  return { alreadyLogged: existing !== null };
}

/**
 * Toggle a habit log using one half-open UTC day range `[dayUtc, nextDayUtc)`.
 * Shared by Web POST and AI `toggleHabit` so legacy non-midnight or duplicated rows
 * for a recognized day key are cleared cleanly on uncheck, while new writes use UTC midnight.
 */
export async function toggleHabitLogForDayKey(input: {
  itemId: string;
  dateKey: string;
  value?: number;
  note?: string | null;
  level?: HabitLevel;
}) {
  const level = input.level ?? "normal";
  const { dayUtc, nextDayUtc } = habitDayRange(input.dateKey);
  const where = { itemId: input.itemId, date: { gte: dayUtc, lt: nextDayUtc } };
  const existing = await db.habitLog.findMany({ where });
  if (existing.length === 0) {
    const log = await db.habitLog.create({
      data: {
        itemId: input.itemId,
        date: dayUtc,
        value: input.value ?? 1,
        note: input.note ?? null,
        level,
      },
    });
    return { logged: true as const, level, log };
  }
  if (existing.some((l) => l.level === level)) {
    await db.habitLog.deleteMany({ where });
    return { logged: false as const, level: null };
  }
  // Switch level, keeping value and note, so a day never holds two levels.
  await db.habitLog.updateMany({ where, data: { level } });
  return { logged: true as const, level, log: { ...existing[0]!, level } };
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

function serializeItemBase(item: LifeItemLike) {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    content: item.content ?? null,
    priority: item.priority ?? 0,
    dueDate: toIsoOrNull(item.dueDate),
    completedAt: toIsoOrNull(item.completedAt),
    createdAt: toIsoOrNull(item.createdAt),
    updatedAt: toIsoOrNull(item.updatedAt),
  };
}

export function serializeItem(item: LifeItemLike) {
  return {
    ...serializeItemBase(item),
    type: item.type,
    project: item.project ? { id: item.project.id, name: item.project.name } : null,
    startDate: toIsoOrNull(item.startDate),
    tags: (item.tags ?? []).map((entry) => entry.tag.name),
    // Type-only widening: ItemMetadata (an interface) lacks the index signature the output schema needs.
    metadata: parseItemMetadata(item.metadata) as Record<string, unknown> | null,
  };
}

export function serializeTask(item: LifeItemLike) {
  return {
    ...serializeItemBase(item),
    project: item.project?.name ?? null,
    commitment: item.commitment ?? "commit",
    hardDeadline: item.hardDeadline ?? false,
    promisedTo: item.promisedTo ?? null,
    energy: item.energy ?? 0,
    durationMinutes: item.durationMinutes ?? null,
    scheduledAt: toIsoOrNull(item.scheduledAt),
    timeBlockStart: toIsoOrNull(item.timeBlockStart),
    timeBlockEnd: toIsoOrNull(item.timeBlockEnd),
    rescheduleCount: item.rescheduleCount ?? 0,
    lastSlipReason: item.lastSlipReason ?? null,
  };
}

export function serializeProjectSummary(project: LifeProjectLike) {
  return {
    id: project.id,
    name: project.name,
    description: project.description ?? null,
    domain: project.domain?.key ?? null,
    status: project.status,
    progress: project.progress ?? 0,
    itemCount: project._count?.items ?? 0,
    targetDate: toIsoOrNull(project.targetDate),
  };
}

export function serializeProject(project: LifeProjectLike) {
  return {
    ...serializeProjectSummary(project),
    color: project.color ?? "#71717a",
    icon: project.icon ?? null,
    startDate: toIsoOrNull(project.startDate),
    completedAt: toIsoOrNull(project.completedAt),
    createdAt: toIsoOrNull(project.createdAt),
    updatedAt: toIsoOrNull(project.updatedAt),
  };
}

export function getEffectiveTimestampMs(item: {
  scheduledAt?: Date | string | null;
  createdAt?: Date | string | null;
}): number {
  return toTimestampMs(item.scheduledAt) || toTimestampMs(item.createdAt);
}

/**
 * Load the effective IANA timezone from the user's preferences Setting row (`prefs-<userId>`).
 * Falls back to `getEffectiveTimezone()` if preferences are missing or invalid.
 */
export async function loadUserTimezone(userId?: string): Promise<string> {
  try {
    return getPrefsTimezone(await loadStoredPrefs(userId));
  } catch {
    // Fall back to default effective timezone when preferences are unavailable
  }

  return getEffectiveTimezone();
}
