import type { Prisma, PrismaClient } from "@prisma/client";
import { parseJsonObject } from "@/lib/api";
import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import { parseDateOrNull, toIsoOrNull } from "@/lib/dates";
import { db } from "@/lib/db";
import { hasRealObligation } from "@/lib/validators";
import type {
  CleanSlateActionDTO,
  CleanSlateApplyPayload,
  CleanSlateApplyResponse,
  CleanSlateDismissResponse,
  CleanSlateItemDTO,
  CleanSlateKeepItemDTO,
  CleanSlatePreviewDTO,
  CleanSlateUndoResponse,
} from "@/types/life-os";

export const CLEAN_SLATE_SETTING_ID = "clean-slate";
export const DEFAULT_IDLE_DAYS = 14;

export interface CleanSlateOptions {
  /** Days without an update before a soft task is snoozed. */
  idleDays?: number;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const AWAY_DAYS_THRESHOLD = 3;
const SOFT_TASK_OFFER_THRESHOLD = 5;
const DISMISS_COOLDOWN_MS = 3 * DAY_MS;
const STALE_ACTION_MS = 48 * HOUR_MS;

type CleanSlateClient = PrismaClient | Prisma.TransactionClient;

export interface CleanSlateTaskRow {
  id: string;
  type: string;
  title: string;
  status: string;
  hardDeadline: boolean;
  promisedTo: string | null;
  recurrenceRule: string | null;
  dueDate: Date | null;
  updatedAt: Date;
}

export interface CleanSlateActionRow {
  id: string;
  actionType: string;
  summary: string;
  status: string;
  expiresAt: Date | null;
  createdAt: Date;
}

interface CleanSlateUndoItem {
  id: string;
  status: string;
  dueDate: string | null;
  op?: "snooze" | "clearDate";
}

interface CleanSlateStoredState {
  dismissedAt?: string;
  lastApplied?: {
    appliedAt: string;
    items: CleanSlateUndoItem[];
    actionIds: string[];
  };
}

export interface ClassifiedCleanSlateCandidates {
  snoozeTasks: CleanSlateTaskRow[];
  clearDateTasks: CleanSlateTaskRow[];
  expireActionRows: CleanSlateActionRow[];
  keepTasks: CleanSlateTaskRow[];
}

const CLEAN_SLATE_TASK_SELECT = {
  id: true,
  type: true,
  title: true,
  status: true,
  hardDeadline: true,
  promisedTo: true,
  recurrenceRule: true,
  dueDate: true,
  updatedAt: true,
} as const;

const CLEAN_SLATE_ACTION_SELECT = {
  id: true,
  actionType: true,
  summary: true,
  status: true,
  expiresAt: true,
  createdAt: true,
} as const;

async function loadCleanSlateState(client: CleanSlateClient): Promise<CleanSlateStoredState> {
  const row = await client.setting.findUnique({ where: { id: CLEAN_SLATE_SETTING_ID } });
  return parseJsonObject<CleanSlateStoredState>(row?.value) ?? {};
}

async function saveCleanSlateState(
  client: CleanSlateClient,
  state: CleanSlateStoredState,
): Promise<void> {
  const serialized = JSON.stringify(state);
  await client.setting.upsert({
    where: { id: CLEAN_SLATE_SETTING_ID },
    update: { value: serialized },
    create: { id: CLEAN_SLATE_SETTING_ID, value: serialized },
  });
}

async function loadCleanSlateSnapshot(
  client: CleanSlateClient,
  now: Date,
  timezone: string,
  opts: CleanSlateOptions,
): Promise<ClassifiedCleanSlateCandidates & { state: CleanSlateStoredState }> {
  const [tasks, actions, state] = await Promise.all([
    client.item.findMany({
      where: { type: "task", status: "active" },
      select: CLEAN_SLATE_TASK_SELECT,
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    }),
    client.pendingAction.findMany({
      where: { status: "pending" },
      select: CLEAN_SLATE_ACTION_SELECT,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    loadCleanSlateState(client),
  ]);

  return {
    ...classifyCleanSlateCandidates(tasks, actions, now, timezone, opts),
    state,
  };
}

function pickEligibleById<T extends { id: string }>(
  ids: string[],
  eligible: T[],
  exclude?: ReadonlySet<string>,
): T[] {
  const byId = new Map(eligible.map((row) => [row.id, row]));
  const picked: T[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id) || exclude?.has(id)) continue;
    seen.add(id);
    const row = byId.get(id);
    if (row) picked.push(row);
  }
  return picked;
}

/**
 * Pure classification of active tasks and pending actions into Clean Slate buckets.
 * Real obligations (`hardDeadline` or `promisedTo`) and recurring tasks are never queued for change.
 */
export function classifyCleanSlateCandidates(
  tasks: CleanSlateTaskRow[],
  actions: CleanSlateActionRow[],
  now: Date,
  timezone: string,
  { idleDays = DEFAULT_IDLE_DAYS }: CleanSlateOptions = {},
): ClassifiedCleanSlateCandidates {
  const { start: todayStart } = getDayBoundsInTimezone(now, timezone);
  const todayStartMs = todayStart.getTime();
  const snoozeCutoffMs = now.getTime() - idleDays * DAY_MS;
  const staleActionCutoffMs = now.getTime() - STALE_ACTION_MS;

  const snoozeTasks: CleanSlateTaskRow[] = [];
  const clearDateTasks: CleanSlateTaskRow[] = [];
  const keepTasks: CleanSlateTaskRow[] = [];

  for (const task of tasks) {
    if (task.type !== "task" || task.status !== "active") {
      continue;
    }

    const dueMs = task.dueDate ? task.dueDate.getTime() : null;
    const isPastDue = dueMs !== null && dueMs < todayStartMs;

    if (hasRealObligation(task)) {
      if (isPastDue) {
        keepTasks.push(task);
      }
      continue;
    }

    if (task.recurrenceRule?.trim()) {
      continue;
    }

    const isIdle = task.updatedAt.getTime() < snoozeCutoffMs;
    if (isIdle && (dueMs === null || isPastDue)) {
      snoozeTasks.push(task);
    } else if (isPastDue) {
      clearDateTasks.push(task);
    }
  }

  const expireActionRows: CleanSlateActionRow[] = [];
  for (const action of actions) {
    if (action.status !== "pending") continue;
    const isExpiredByTime = action.expiresAt !== null && action.expiresAt.getTime() < now.getTime();
    const isStaleByAge = action.createdAt.getTime() < staleActionCutoffMs;
    if (isExpiredByTime || isStaleByAge) {
      expireActionRows.push(action);
    }
  }

  return { snoozeTasks, clearDateTasks, expireActionRows, keepTasks };
}

/**
 * Pure Clean Slate offer predicate and away-days calculator.
 */
export function computeCleanSlateOffer(opts: {
  lastActiveAt: Date | null;
  now: Date;
  dismissedAt: Date | null;
  snoozeCount: number;
  clearDateCount: number;
  expireActionsCount: number;
}): { offer: boolean; awayDays: number } {
  const nowMs = opts.now.getTime();
  const awayMs = opts.lastActiveAt ? Math.max(0, nowMs - opts.lastActiveAt.getTime()) : 0;
  const awayDays = opts.lastActiveAt ? Math.floor(awayMs / DAY_MS) : 0;
  const awayEnough = opts.lastActiveAt !== null && awayMs >= AWAY_DAYS_THRESHOLD * DAY_MS;
  const hasSoftBacklog = opts.snoozeCount + opts.clearDateCount >= SOFT_TASK_OFFER_THRESHOLD;
  const dismissedRecently =
    opts.dismissedAt !== null && nowMs - opts.dismissedAt.getTime() < DISMISS_COOLDOWN_MS;
  const hasChanges = opts.snoozeCount + opts.clearDateCount + opts.expireActionsCount > 0;

  return {
    offer: (awayEnough || hasSoftBacklog) && !dismissedRecently && hasChanges,
    awayDays,
  };
}

/**
 * Computes the user's most recent activity timestamp from explicit user actions only.
 * Intentionally ignores `Item.updatedAt` because background scheduler runs mutate it.
 */
export async function computeLastActiveAt(prisma: PrismaClient = db): Promise<Date | null> {
  const [latestCreated, latestCompleted, latestHabit, latestUserMsg] = await Promise.all([
    prisma.item.findFirst({
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.item.findFirst({
      where: { completedAt: { not: null } },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
    }),
    prisma.habitLog.findFirst({
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.agentMessage.findFirst({
      where: { role: "user" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);

  const candidates = [
    latestCreated?.createdAt ?? null,
    latestCompleted?.completedAt ?? null,
    latestHabit?.createdAt ?? null,
    latestUserMsg?.createdAt ?? null,
  ].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));

  if (candidates.length === 0) return null;
  return candidates.reduce((maxDate, d) => (d.getTime() > maxDate.getTime() ? d : maxDate));
}

function serializeTaskEntry(task: CleanSlateTaskRow): CleanSlateItemDTO {
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    updatedAt: task.updatedAt.toISOString(),
  };
}

function serializeKeepEntry(task: CleanSlateTaskRow): CleanSlateKeepItemDTO {
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    hardDeadline: Boolean(task.hardDeadline),
    promisedTo: task.promisedTo?.trim() || null,
  };
}

function serializeActionEntry(action: CleanSlateActionRow): CleanSlateActionDTO {
  return {
    id: action.id,
    summary: action.summary,
    actionType: action.actionType,
    createdAt: action.createdAt.toISOString(),
    expiresAt: toIsoOrNull(action.expiresAt),
  };
}

/**
 * Read-only Clean Slate preview: never writes to the database.
 */
export async function getCleanSlatePreview(
  prisma: PrismaClient,
  now: Date,
  timezone: string,
  opts: CleanSlateOptions = {},
): Promise<CleanSlatePreviewDTO> {
  const [{ snoozeTasks, clearDateTasks, expireActionRows, keepTasks, state }, lastActiveAt] =
    await Promise.all([
      loadCleanSlateSnapshot(prisma, now, timezone, opts),
      computeLastActiveAt(prisma),
    ]);

  const { offer, awayDays } = computeCleanSlateOffer({
    lastActiveAt,
    now,
    dismissedAt: parseDateOrNull(state.dismissedAt),
    snoozeCount: snoozeTasks.length,
    clearDateCount: clearDateTasks.length,
    expireActionsCount: expireActionRows.length,
  });

  return {
    offer,
    awayDays,
    snooze: snoozeTasks.map(serializeTaskEntry),
    clearDate: clearDateTasks.map(serializeTaskEntry),
    expireActions: expireActionRows.map(serializeActionEntry),
    keep: keepTasks.map(serializeKeepEntry),
  };
}

/**
 * Applies Clean Slate changes inside a single transaction after re-checking every submitted ID
 * against current eligibility rules ("all" takes every eligible row) so real obligations, recurring
 * items, or modified items are never touched even if a preview went stale.
 */
export async function applyCleanSlate(
  prisma: PrismaClient,
  now: Date,
  timezone: string,
  ids: CleanSlateApplyPayload | "all",
  opts: CleanSlateOptions = {},
): Promise<CleanSlateApplyResponse> {
  return prisma.$transaction(async (tx) => {
    const { snoozeTasks, clearDateTasks, expireActionRows, state } = await loadCleanSlateSnapshot(
      tx,
      now,
      timezone,
      opts,
    );

    const snoozeTargets = ids === "all" ? snoozeTasks : pickEligibleById(ids.snooze, snoozeTasks);
    const snoozeSet = new Set(snoozeTargets.map((t) => t.id));
    const clearDateTargets =
      ids === "all" ? clearDateTasks : pickEligibleById(ids.clearDate, clearDateTasks, snoozeSet);
    const actionTargets =
      ids === "all" ? expireActionRows : pickEligibleById(ids.expireActions, expireActionRows);

    if (snoozeTargets.length === 0 && clearDateTargets.length === 0 && actionTargets.length === 0) {
      return {
        applied: false,
        snoozedCount: 0,
        clearedDateCount: 0,
        expiredActionsCount: 0,
      };
    }

    const undoItems: CleanSlateUndoItem[] = [];
    const taskBatches: Array<{
      targets: CleanSlateTaskRow[];
      op: "snooze" | "clearDate";
      data: Prisma.ItemUpdateInput;
    }> = [
      { targets: snoozeTargets, op: "snooze", data: { status: "snoozed" } },
      { targets: clearDateTargets, op: "clearDate", data: { dueDate: null } },
    ];

    for (const batch of taskBatches) {
      for (const task of batch.targets) {
        undoItems.push({
          id: task.id,
          status: task.status,
          dueDate: toIsoOrNull(task.dueDate),
          op: batch.op,
        });
        await tx.item.update({
          where: { id: task.id },
          data: batch.data,
        });
      }
    }

    const actionIds = actionTargets.map((a) => a.id);
    if (actionIds.length > 0) {
      await tx.pendingAction.updateMany({
        where: { id: { in: actionIds }, status: "pending" },
        data: { status: "expired" },
      });
    }

    await saveCleanSlateState(tx, {
      ...(state.dismissedAt ? { dismissedAt: state.dismissedAt } : {}),
      lastApplied: {
        appliedAt: now.toISOString(),
        items: undoItems,
        actionIds,
      },
    });

    return {
      applied: true,
      snoozedCount: snoozeTargets.length,
      clearedDateCount: clearDateTargets.length,
      expiredActionsCount: actionIds.length,
    };
  });
}

/**
 * Restores only fields whose current DB value still matches what `applyCleanSlate` wrote,
 * preserving any user edits made after apply. Repeating undo is a safe no-op.
 */
export async function undoCleanSlate(prisma: PrismaClient = db): Promise<CleanSlateUndoResponse> {
  return prisma.$transaction(async (tx) => {
    const state = await loadCleanSlateState(tx);
    const lastApplied = state.lastApplied;
    if (!lastApplied) {
      return { undone: false, restoredItems: 0, restoredActions: 0 };
    }

    let restoredItems = 0;
    for (const entry of lastApplied.items) {
      const current = await tx.item.findUnique({
        where: { id: entry.id },
        select: { id: true, status: true, dueDate: true },
      });
      if (!current) continue;

      const updateData: { status?: string; dueDate?: Date | null } = {};
      if (
        (entry.op === "snooze" || (!entry.op && entry.status !== "snoozed")) &&
        current.status === "snoozed"
      ) {
        updateData.status = entry.status;
      }
      if (
        (entry.op === "clearDate" || (!entry.op && entry.dueDate !== null)) &&
        current.dueDate === null
      ) {
        updateData.dueDate = entry.dueDate ? new Date(entry.dueDate) : null;
      }

      if (Object.keys(updateData).length > 0) {
        await tx.item.update({
          where: { id: entry.id },
          data: updateData,
        });
        restoredItems += 1;
      }
    }

    let restoredActions = 0;
    if (lastApplied.actionIds.length > 0) {
      const res = await tx.pendingAction.updateMany({
        where: { id: { in: lastApplied.actionIds }, status: "expired" },
        data: { status: "pending" },
      });
      restoredActions = res.count;
    }

    await saveCleanSlateState(tx, state.dismissedAt ? { dismissedAt: state.dismissedAt } : {});

    return {
      undone: true,
      restoredItems,
      restoredActions,
    };
  });
}

/**
 * Dismisses the Clean Slate offer for 3 days without changing any items or actions.
 */
export async function dismissCleanSlate(
  prisma: PrismaClient,
  now: Date,
): Promise<CleanSlateDismissResponse> {
  const priorState = await loadCleanSlateState(prisma);
  const dismissedAt = now.toISOString();
  await saveCleanSlateState(prisma, {
    ...(priorState.lastApplied ? { lastApplied: priorState.lastApplied } : {}),
    dismissedAt,
  });
  return { dismissedAt };
}
