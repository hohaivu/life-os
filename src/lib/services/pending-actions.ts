import type { FinanceBudget, Item, Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";
import { LEGACY_DOMAIN_REMAP, type DomainKey } from "@/lib/constants";
import { updateSlackProposalMessage } from "@/lib/slack/client";
import type {
  PendingActionPayload,
  PendingActionPayloadEntry,
  PendingActionServerExecutionResult,
} from "@/types/life-os";

export type PendingDecision = "approve" | "reject" | "edit";

export interface SlackChannelRef {
  channelId?: string;
  messageTs?: string;
  threadTs?: string;
  tokenId?: string;
}

export class PendingActionConflictError extends Error {
  readonly statusCode = 409;
  readonly currentStatus: string;

  constructor(id: string, currentStatus: string) {
    super(`PendingAction ${id} was already resolved with status "${currentStatus}"`);
    this.name = "PendingActionConflictError";
    this.currentStatus = currentStatus;
  }
}

export class PendingActionNotFoundError extends Error {
  readonly statusCode = 404;

  constructor(id: string) {
    super(`PendingAction ${id} not found`);
    this.name = "PendingActionNotFoundError";
  }
}

export function canonicalizeDomainKey(raw?: string | null): DomainKey | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  if (key === "life" || key === "work" || key === "growth" || key === "finance") {
    return key;
  }
  return LEGACY_DOMAIN_REMAP[key] ?? null;
}

function asPendingActionPayload(
  val: Prisma.JsonValue | PendingActionPayload | null | undefined,
): PendingActionPayload {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as PendingActionPayload;
  }
  return {};
}

function asPayloadEntry(val: PendingActionPayloadEntry | string): PendingActionPayloadEntry {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val;
  }
  return typeof val === "string" ? { title: val } : {};
}

function asSlackChannelRef(
  val: Prisma.JsonValue | SlackChannelRef | null | undefined,
): SlackChannelRef {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as SlackChannelRef;
  }
  return {};
}

function parseOptionalDate(val: string | Date | null | undefined): Date | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? undefined : val;
  if (typeof val === "string") {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }
  return undefined;
}

async function resolveDomainId(
  tx: Prisma.TransactionClient,
  domainKey?: string | null,
  explicitDomainId?: string | null,
): Promise<string | null> {
  if (explicitDomainId) return explicitDomainId;
  const canonical = canonicalizeDomainKey(domainKey);
  if (!canonical) return null;
  const domain = await tx.domain.findUnique({
    where: { key: canonical },
    select: { id: true },
  });
  return domain?.id ?? null;
}

export interface CreatePendingActionInput {
  source: string;
  channelRef?: SlackChannelRef | null;
  actionType: string;
  summary: string;
  payload: PendingActionPayload;
  expiresHours?: number;
}

export async function createPendingAction(
  input: CreatePendingActionInput,
  prisma: PrismaClient = db,
) {
  const expiresHours = input.expiresHours ?? 48;
  const expiresAt = expiresHours > 0 ? new Date(Date.now() + expiresHours * 3600_000) : null;

  return prisma.pendingAction.create({
    data: {
      source: input.source,
      channelRef: (input.channelRef ?? undefined) as Prisma.InputJsonValue | undefined,
      actionType: input.actionType,
      summary: input.summary,
      payload: input.payload as Prisma.InputJsonValue,
      status: "pending",
      expiresAt,
    },
  });
}

// Expired pending rows stay in the DB for auditability but are hidden from lists.
export function pendingActionListWhere(
  status: string | undefined,
  now: Date = new Date(),
): Prisma.PendingActionWhereInput {
  if (!status || status === "all") {
    return {};
  }
  if (status === "pending") {
    return {
      status: "pending",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    };
  }
  return { status };
}

async function executeActionPayload(
  tx: Prisma.TransactionClient,
  actionType: string,
  payload: PendingActionPayload,
): Promise<PendingActionServerExecutionResult> {
  switch (actionType) {
    case "decompose_goal": {
      const name = String(payload.goalTitle || payload.projectName || payload.title || "").trim();
      if (!name) throw new Error("decompose_goal payload missing goalTitle/projectName");

      const domainId = await resolveDomainId(
        tx,
        typeof payload.domainKey === "string"
          ? payload.domainKey
          : typeof payload.domain === "string"
            ? payload.domain
            : null,
        typeof payload.domainId === "string" ? payload.domainId : null,
      );

      const project = await tx.project.create({
        data: {
          name,
          description: typeof payload.description === "string" ? payload.description : null,
          domainId,
          status: "active",
          targetDate: parseOptionalDate(payload.targetDate) ?? null,
        },
      });

      const rawTasks = Array.isArray(payload.tasks)
        ? payload.tasks
        : Array.isArray(payload.steps)
          ? payload.steps
          : Array.isArray(payload.items)
            ? payload.items
            : [];

      const createdItems: Item[] = [];
      for (const entry of rawTasks) {
        const t = asPayloadEntry(entry);
        const title = String(t.title || "").trim();
        if (!title) continue;

        const taskDomainId =
          (await resolveDomainId(
            tx,
            typeof t.domainKey === "string" ? t.domainKey : null,
            typeof t.domainId === "string" ? t.domainId : null,
          )) ?? domainId;

        const created = await tx.item.create({
          data: {
            type: "task",
            title,
            content: typeof t.content === "string" ? t.content : null,
            domainId: taskDomainId,
            projectId: project.id,
            status: "active",
            priority: typeof t.priority === "number" ? t.priority : 1,
            energy: typeof t.energy === "number" ? t.energy : 0,
            durationMinutes: typeof t.durationMinutes === "number" ? t.durationMinutes : 25,
            dueDate: parseOptionalDate(t.dueDate) ?? null,
          },
        });
        createdItems.push(created);
      }

      return { project, items: createdItems };
    }

    case "time_block": {
      const rawBlocks = Array.isArray(payload.blocks) ? payload.blocks : [];
      if (rawBlocks.length === 0) throw new Error("time_block payload missing blocks");

      const updatedItems: Item[] = [];
      for (const entry of rawBlocks) {
        const blk = asPayloadEntry(entry);
        const start = parseOptionalDate(blk.timeBlockStart);
        const end = parseOptionalDate(blk.timeBlockEnd);
        if (!start || !end) {
          throw new Error("time_block entry requires valid timeBlockStart and timeBlockEnd");
        }
        const computedMinutes = Math.max(5, Math.round((end.getTime() - start.getTime()) / 60000));
        const durationMinutes =
          typeof blk.durationMinutes === "number" && blk.durationMinutes > 0
            ? blk.durationMinutes
            : computedMinutes;
        const scheduledAt = parseOptionalDate(blk.scheduledAt) ?? start;

        if (typeof blk.itemId === "string" && blk.itemId.trim()) {
          const updated = await tx.item.update({
            where: { id: blk.itemId.trim() },
            data: {
              timeBlockStart: start,
              timeBlockEnd: end,
              scheduledAt,
              durationMinutes,
              status: "active",
            },
          });
          updatedItems.push(updated);
        } else {
          const domainId = await resolveDomainId(
            tx,
            typeof blk.domainKey === "string" ? blk.domainKey : null,
          );
          const created = await tx.item.create({
            data: {
              type: "task",
              title: String(blk.title || "Focus block").trim(),
              domainId,
              status: "active",
              timeBlockStart: start,
              timeBlockEnd: end,
              scheduledAt,
              durationMinutes,
            },
          });
          updatedItems.push(created);
        }
      }

      return { updatedItems };
    }

    case "reschedule": {
      const rawUpdates = Array.isArray(payload.updates)
        ? payload.updates
        : Array.isArray(payload.items)
          ? payload.items
          : [];
      if (rawUpdates.length === 0) throw new Error("reschedule payload missing updates");

      const defaultReason = typeof payload.slipReason === "string" ? payload.slipReason : undefined;
      const rescheduledItems: Item[] = [];

      for (const entry of rawUpdates) {
        const u = asPayloadEntry(entry);
        const itemId = typeof u.itemId === "string" ? u.itemId.trim() : "";
        if (!itemId) continue;

        const data: Prisma.ItemUpdateInput = {
          rescheduleCount: { increment: 1 },
        };

        const dueDate = parseOptionalDate(u.dueDate);
        if (dueDate !== undefined) data.dueDate = dueDate;

        const scheduledAt = parseOptionalDate(u.scheduledAt);
        if (scheduledAt !== undefined) data.scheduledAt = scheduledAt;

        const timeBlockStart = parseOptionalDate(u.timeBlockStart);
        if (timeBlockStart !== undefined) data.timeBlockStart = timeBlockStart;

        const timeBlockEnd = parseOptionalDate(u.timeBlockEnd);
        if (timeBlockEnd !== undefined) data.timeBlockEnd = timeBlockEnd;

        const reason = typeof u.lastSlipReason === "string" ? u.lastSlipReason : defaultReason;
        if (reason !== undefined) {
          data.lastSlipReason = reason;
        }

        const updated = await tx.item.update({
          where: { id: itemId },
          data,
        });
        rescheduledItems.push(updated);
      }

      return { rescheduledItems };
    }

    case "budget_update": {
      const entries = Array.isArray(payload.budgets) ? payload.budgets : [payload];
      const budgets: FinanceBudget[] = [];

      for (const entry of entries) {
        const b = asPayloadEntry(entry);
        const month = String(b.month || "").trim();
        const category = String(b.category || "").trim();
        const limitAmount = Number(b.limitAmount);
        const currency = b.currency === "USD" ? "USD" : "VND";

        if (
          !/^\d{4}-\d{2}$/.test(month) ||
          !category ||
          !Number.isFinite(limitAmount) ||
          limitAmount < 0
        ) {
          throw new Error(
            "budget_update requires valid month (YYYY-MM), category, and non-negative limitAmount",
          );
        }

        const upserted = await tx.financeBudget.upsert({
          where: { month_category: { month, category } },
          update: { limitAmount, currency },
          create: { month, category, limitAmount, currency },
        });
        budgets.push(upserted);
      }

      return budgets.length === 1 ? { budget: budgets[0] } : { budgets };
    }

    case "batch_create": {
      const rawItems = Array.isArray(payload.items) ? payload.items : [];
      if (rawItems.length === 0) throw new Error("batch_create payload missing items");

      const createdItems: Item[] = [];
      for (const entry of rawItems) {
        const item = asPayloadEntry(entry);
        const title = String(item.title || "").trim();
        if (!title) continue;

        const domainId = await resolveDomainId(
          tx,
          typeof item.domainKey === "string" ? item.domainKey : null,
          typeof item.domainId === "string" ? item.domainId : null,
        );

        const created = await tx.item.create({
          data: {
            type: typeof item.type === "string" && item.type ? item.type : "task",
            title,
            content: typeof item.content === "string" ? item.content : null,
            domainId,
            projectId: typeof item.projectId === "string" ? item.projectId : null,
            status: typeof item.status === "string" && item.status ? item.status : "active",
            priority: typeof item.priority === "number" ? item.priority : 0,
            energy: typeof item.energy === "number" ? item.energy : 0,
            durationMinutes: typeof item.durationMinutes === "number" ? item.durationMinutes : null,
            dueDate: parseOptionalDate(item.dueDate) ?? null,
            scheduledAt: parseOptionalDate(item.scheduledAt) ?? null,
          },
        });
        createdItems.push(created);
      }

      return { items: createdItems };
    }

    default:
      throw new Error(`Unsupported PendingAction actionType: ${actionType}`);
  }
}

export interface ResolvePendingActionInput {
  decision: PendingDecision;
  editedPayload?: PendingActionPayload;
  resolvedBy: string;
}

export async function resolvePendingAction(
  id: string,
  input: ResolvePendingActionInput,
  prisma: PrismaClient = db,
) {
  const targetStatus = input.decision === "reject" ? "rejected" : "approved";

  // Atomically claim the pending row inside a transaction to prevent double execution
  const claimed = await prisma.$transaction(async (tx) => {
    const claimResult = await tx.pendingAction.updateMany({
      where: { id, status: "pending" },
      data: {
        status: targetStatus,
        resolvedAt: new Date(),
        resolvedBy: input.resolvedBy,
      },
    });

    if (claimResult.count === 0) {
      const existing = await tx.pendingAction.findUnique({ where: { id } });
      if (!existing) {
        throw new PendingActionNotFoundError(id);
      }
      throw new PendingActionConflictError(id, existing.status);
    }

    const row = await tx.pendingAction.findUnique({ where: { id } });
    if (!row) {
      throw new PendingActionNotFoundError(id);
    }
    return row;
  });

  let finalAction = claimed;
  let result: PendingActionServerExecutionResult = null;

  if (input.decision !== "reject") {
    const basePayload = asPendingActionPayload(claimed.payload);
    const effectivePayload: PendingActionPayload = input.editedPayload
      ? { ...basePayload, ...input.editedPayload }
      : basePayload;

    try {
      const executed = await prisma.$transaction(async (tx) => {
        const execResult = await executeActionPayload(tx, claimed.actionType, effectivePayload);
        const updatedAction = await tx.pendingAction.update({
          where: { id },
          data: {
            status: "executed",
            payload: effectivePayload as Prisma.InputJsonValue,
            error: null,
          },
        });
        return { updatedAction, execResult };
      });
      finalAction = executed.updatedAction;
      result = executed.execResult;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      finalAction = await prisma.pendingAction.update({
        where: { id },
        data: {
          status: "failed",
          error: errorMessage.slice(0, 1000),
        },
      });
    }
  }

  // Best-effort Slack sync so Web UI & Slack stay aligned
  const channelRef = asSlackChannelRef(finalAction.channelRef);
  const channelId = typeof channelRef.channelId === "string" ? channelRef.channelId : "";
  const messageTs = typeof channelRef.messageTs === "string" ? channelRef.messageTs : "";
  if (channelId && messageTs) {
    await updateSlackProposalMessage({
      channelId,
      messageTs,
      actionId: finalAction.id,
      summary: finalAction.summary,
      status: finalAction.status,
      resolvedBy: finalAction.resolvedBy,
      error: finalAction.error,
    });
  }

  return { action: finalAction, result };
}
