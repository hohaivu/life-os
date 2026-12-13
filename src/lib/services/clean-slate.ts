import { getDayBoundsInTimezone } from "@/lib/ai/timezone";
import { toIsoOrNull } from "@/lib/services/life";
import { hasRealObligation } from "@/lib/validators";

export const CLEAN_SLATE_SETTING_ID = "clean-slate";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const AWAY_DAYS_THRESHOLD = 3;
export const SOFT_TASK_OFFER_THRESHOLD = 5;
export const DISMISS_COOLDOWN_MS = 3 * DAY_MS;
export const SNOOZE_IDLE_MS = 14 * DAY_MS;
export const STALE_ACTION_MS = 48 * HOUR_MS;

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

export interface CleanSlateItemEntry {
  id: string;
  title: string;
  dueDate: string | null;
  updatedAt: string;
}

export interface CleanSlateKeepEntry {
  id: string;
  title: string;
  dueDate: string | null;
  hardDeadline: boolean;
  promisedTo: string | null;
}

export interface CleanSlateActionEntry {
  id: string;
  summary: string;
  actionType: string;
  createdAt: string;
  expiresAt: string | null;
}

export interface CleanSlatePreview {
  offer: boolean;
  awayDays: number;
  snooze: CleanSlateItemEntry[];
  clearDate: CleanSlateItemEntry[];
  expireActions: CleanSlateActionEntry[];
  keep: CleanSlateKeepEntry[];
}

export interface CleanSlateUndoItem {
  id: string;
  status: string;
  dueDate: string | null;
  op?: "snooze" | "clearDate";
}

export interface CleanSlateStoredState {
  dismissedAt?: string;
  lastApplied?: {
    appliedAt: string;
    items: CleanSlateUndoItem[];
    actionIds: string[];
  };
}

export interface CleanSlateApplyIds {
  snooze: string[];
  clearDate: string[];
  expireActions: string[];
}

export interface CleanSlateApplyResult {
  applied: boolean;
  snoozedCount: number;
  clearedDateCount: number;
  expiredActionsCount: number;
}

export interface CleanSlateUndoResult {
  undone: boolean;
  restoredItems: number;
  restoredActions: number;
}

export interface CleanSlateDismissResult {
  dismissedAt: string;
}

export interface CleanSlateTxClient {
  item: {
    findMany(args: {
      where: { type: "task"; status: "active" };
      select: {
        id: true;
        type: true;
        title: true;
        status: true;
        hardDeadline: true;
        promisedTo: true;
        recurrenceRule: true;
        dueDate: true;
        updatedAt: true;
      };
      orderBy: Array<{ updatedAt: "asc" } | { id: "asc" }>;
    }): Promise<CleanSlateTaskRow[]>;
    findUnique(args: {
      where: { id: string };
      select: { id: true; status: true; dueDate: true };
    }): Promise<{ id: string; status: string; dueDate: Date | null } | null>;
    update(args: {
      where: { id: string };
      data: { status?: string; dueDate?: Date | null };
    }): Promise<unknown>;
  };
  pendingAction: {
    findMany(args: {
      where: { status: "pending" };
      select: {
        id: true;
        actionType: true;
        summary: true;
        status: true;
        expiresAt: true;
        createdAt: true;
      };
      orderBy: Array<{ createdAt: "asc" } | { id: "asc" }>;
    }): Promise<CleanSlateActionRow[]>;
    updateMany(args: {
      where: { id: string; status: string } | { id: { in: string[] }; status: string };
      data: { status: string };
    }): Promise<{ count: number }>;
  };
  setting: {
    findUnique(args: { where: { id: string } }): Promise<{ id: string; value: string } | null>;
    upsert(args: {
      where: { id: string };
      update: { value: string };
      create: { id: string; value: string };
    }): Promise<unknown>;
  };
}

export interface CleanSlateDbClient extends CleanSlateTxClient {
  item: CleanSlateTxClient["item"] & {
    findFirst(args: {
      where?: { completedAt: { not: null } };
      orderBy: { createdAt: "desc" } | { completedAt: "desc" };
      select: { createdAt: true } | { completedAt: true };
    }): Promise<{ createdAt?: Date; completedAt?: Date | null } | null>;
  };
  habitLog: {
    findFirst(args: {
      orderBy: { createdAt: "desc" };
      select: { createdAt: true };
    }): Promise<{ createdAt: Date } | null>;
  };
  agentMessage: {
    findFirst(args: {
      where: { role: "user" };
      orderBy: { createdAt: "desc" };
      select: { createdAt: true };
    }): Promise<{ createdAt: Date } | null>;
  };
  $transaction<T>(fn: (tx: CleanSlateTxClient) => Promise<T>): Promise<T>;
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

/**
 * Returns true when an item is a non-recurring active soft task (no real deadline or promise).
 */
export function isSoftTask(item: {
  type: string;
  status: string;
  hardDeadline?: boolean | null;
  promisedTo?: string | null;
  recurrenceRule?: string | null;
}): boolean {
  return (
    item.type === "task" &&
    item.status === "active" &&
    !hasRealObligation(item) &&
    !item.recurrenceRule?.trim()
  );
}

function parseCleanSlateState(raw: string | null | undefined): CleanSlateStoredState {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as CleanSlateStoredState;
    }
  } catch {
    // Ignore malformed state JSON and treat as empty
  }
  return {};
}

function parseIsoDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export interface ClassifiedCleanSlateCandidates {
  snoozeTasks: CleanSlateTaskRow[];
  clearDateTasks: CleanSlateTaskRow[];
  expireActionRows: CleanSlateActionRow[];
  keepTasks: CleanSlateTaskRow[];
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
): ClassifiedCleanSlateCandidates {
  const { start: todayStart } = getDayBoundsInTimezone(now, timezone);
  const todayStartMs = todayStart.getTime();
  const snoozeCutoffMs = now.getTime() - SNOOZE_IDLE_MS;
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

    const isIdle14d = task.updatedAt.getTime() < snoozeCutoffMs;
    if (isIdle14d && (dueMs === null || isPastDue)) {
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
export async function computeLastActiveAt(dbClient: CleanSlateDbClient): Promise<Date | null> {
  const [latestCreated, latestCompleted, latestHabit, latestUserMsg] = await Promise.all([
    dbClient.item.findFirst({
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    dbClient.item.findFirst({
      where: { completedAt: { not: null } },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true },
    }),
    dbClient.habitLog.findFirst({
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    dbClient.agentMessage.findFirst({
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
  let maxDate = candidates[0];
  for (const d of candidates) {
    if (d.getTime() > maxDate.getTime()) {
      maxDate = d;
    }
  }
  return maxDate;
}

function serializeTaskEntry(task: CleanSlateTaskRow): CleanSlateItemEntry {
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    updatedAt: task.updatedAt.toISOString(),
  };
}

function serializeKeepEntry(task: CleanSlateTaskRow): CleanSlateKeepEntry {
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    hardDeadline: Boolean(task.hardDeadline),
    promisedTo: task.promisedTo?.trim() || null,
  };
}

function serializeActionEntry(action: CleanSlateActionRow): CleanSlateActionEntry {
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
  dbClient: CleanSlateDbClient,
  now: Date,
  timezone: string,
): Promise<CleanSlatePreview> {
  const [tasks, actions, lastActiveAt, settingRow] = await Promise.all([
    dbClient.item.findMany({
      where: { type: "task", status: "active" },
      select: CLEAN_SLATE_TASK_SELECT,
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    }),
    dbClient.pendingAction.findMany({
      where: { status: "pending" },
      select: CLEAN_SLATE_ACTION_SELECT,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    computeLastActiveAt(dbClient),
    dbClient.setting.findUnique({ where: { id: CLEAN_SLATE_SETTING_ID } }),
  ]);

  const { snoozeTasks, clearDateTasks, expireActionRows, keepTasks } = classifyCleanSlateCandidates(
    tasks,
    actions,
    now,
    timezone,
  );

  const state = parseCleanSlateState(settingRow?.value);
  const dismissedAt = parseIsoDate(state.dismissedAt);
  const { offer, awayDays } = computeCleanSlateOffer({
    lastActiveAt,
    now,
    dismissedAt,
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

function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => id.length > 0)));
}

/**
 * Applies Clean Slate changes inside a single transaction after re-checking every submitted ID
 * against current eligibility rules so real obligations, recurring items, or modified items
 * are never touched even if a preview went stale.
 */
export async function applyCleanSlate(
  dbClient: CleanSlateDbClient,
  now: Date,
  timezone: string,
  ids: CleanSlateApplyIds,
): Promise<CleanSlateApplyResult> {
  return dbClient.$transaction(async (tx) => {
    const [tasks, actions, existingSetting] = await Promise.all([
      tx.item.findMany({
        where: { type: "task", status: "active" },
        select: CLEAN_SLATE_TASK_SELECT,
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      }),
      tx.pendingAction.findMany({
        where: { status: "pending" },
        select: CLEAN_SLATE_ACTION_SELECT,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      tx.setting.findUnique({ where: { id: CLEAN_SLATE_SETTING_ID } }),
    ]);

    const { snoozeTasks, clearDateTasks, expireActionRows } = classifyCleanSlateCandidates(
      tasks,
      actions,
      now,
      timezone,
    );

    const eligibleSnooze = new Map(snoozeTasks.map((t) => [t.id, t]));
    const eligibleClearDate = new Map(clearDateTasks.map((t) => [t.id, t]));
    const eligibleActions = new Map(expireActionRows.map((a) => [a.id, a]));

    const snoozeTargets = uniqueIds(ids.snooze)
      .map((id) => eligibleSnooze.get(id))
      .filter((t): t is CleanSlateTaskRow => Boolean(t));
    const snoozeSet = new Set(snoozeTargets.map((t) => t.id));

    const clearDateTargets = uniqueIds(ids.clearDate)
      .filter((id) => !snoozeSet.has(id))
      .map((id) => eligibleClearDate.get(id))
      .filter((t): t is CleanSlateTaskRow => Boolean(t));

    const actionTargets = uniqueIds(ids.expireActions)
      .map((id) => eligibleActions.get(id))
      .filter((a): a is CleanSlateActionRow => Boolean(a));

    if (snoozeTargets.length === 0 && clearDateTargets.length === 0 && actionTargets.length === 0) {
      return {
        applied: false,
        snoozedCount: 0,
        clearedDateCount: 0,
        expiredActionsCount: 0,
      };
    }

    const undoItems: CleanSlateUndoItem[] = [];

    for (const task of snoozeTargets) {
      undoItems.push({
        id: task.id,
        status: task.status,
        dueDate: toIsoOrNull(task.dueDate),
        op: "snooze",
      });
      await tx.item.update({
        where: { id: task.id },
        data: { status: "snoozed" },
      });
    }

    for (const task of clearDateTargets) {
      undoItems.push({
        id: task.id,
        status: task.status,
        dueDate: toIsoOrNull(task.dueDate),
        op: "clearDate",
      });
      await tx.item.update({
        where: { id: task.id },
        data: { dueDate: null },
      });
    }

    const actionIds = actionTargets.map((a) => a.id);
    if (actionIds.length > 0) {
      await tx.pendingAction.updateMany({
        where: { id: { in: actionIds }, status: "pending" },
        data: { status: "expired" },
      });
    }

    const priorState = parseCleanSlateState(existingSetting?.value);
    const nextState: CleanSlateStoredState = {
      ...(priorState.dismissedAt ? { dismissedAt: priorState.dismissedAt } : {}),
      lastApplied: {
        appliedAt: now.toISOString(),
        items: undoItems,
        actionIds,
      },
    };
    const serialized = JSON.stringify(nextState);
    await tx.setting.upsert({
      where: { id: CLEAN_SLATE_SETTING_ID },
      update: { value: serialized },
      create: { id: CLEAN_SLATE_SETTING_ID, value: serialized },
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
export async function undoCleanSlate(dbClient: CleanSlateDbClient): Promise<CleanSlateUndoResult> {
  return dbClient.$transaction(async (tx) => {
    const existingSetting = await tx.setting.findUnique({
      where: { id: CLEAN_SLATE_SETTING_ID },
    });
    const state = parseCleanSlateState(existingSetting?.value);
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
      if (entry.op === "snooze" || (!entry.op && entry.status !== "snoozed")) {
        if (current.status === "snoozed") {
          updateData.status = entry.status;
        }
      }
      if (entry.op === "clearDate" || (!entry.op && entry.dueDate !== null)) {
        if (current.dueDate === null) {
          updateData.dueDate = entry.dueDate ? new Date(entry.dueDate) : null;
        }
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

    const nextState: CleanSlateStoredState = state.dismissedAt
      ? { dismissedAt: state.dismissedAt }
      : {};
    const serialized = JSON.stringify(nextState);
    await tx.setting.upsert({
      where: { id: CLEAN_SLATE_SETTING_ID },
      update: { value: serialized },
      create: { id: CLEAN_SLATE_SETTING_ID, value: serialized },
    });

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
  dbClient: CleanSlateDbClient,
  now: Date,
): Promise<CleanSlateDismissResult> {
  const existingSetting = await dbClient.setting.findUnique({
    where: { id: CLEAN_SLATE_SETTING_ID },
  });
  const priorState = parseCleanSlateState(existingSetting?.value);
  const dismissedAt = now.toISOString();
  const nextState: CleanSlateStoredState = {
    ...(priorState.lastApplied ? { lastApplied: priorState.lastApplied } : {}),
    dismissedAt,
  };
  const serialized = JSON.stringify(nextState);
  await dbClient.setting.upsert({
    where: { id: CLEAN_SLATE_SETTING_ID },
    update: { value: serialized },
    create: { id: CLEAN_SLATE_SETTING_ID, value: serialized },
  });
  return { dismissedAt };
}
