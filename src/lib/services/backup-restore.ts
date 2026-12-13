import { Prisma } from "@prisma/client";
import type {
  BackupPayloadInput,
  BackupV1PayloadInput,
  BackupV2PayloadInput,
} from "@/lib/backup-schema";
import type { BackupJsonValue } from "@/lib/backup-schema";

export class BackupRestoreConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupRestoreConflictError";
  }
}

interface ParentSyncPlan<T extends { id: string }> {
  retained: T[];
  created: T[];
  removedIds: string[];
}

function toNullableJsonInput(
  value: BackupJsonValue | null | undefined,
): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as Prisma.InputJsonValue;
}

function toRequiredJsonInput(
  value: BackupJsonValue,
): Prisma.JsonNullValueInput | Prisma.InputJsonValue {
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

function planParentSync<T extends { id: string }>(
  incoming: T[],
  existingRows: Array<{ id: string }>,
  sectionName: string,
): ParentSyncPlan<T> {
  const existingIds = new Set(existingRows.map((row) => row.id));
  const incomingIds = new Set<string>();
  const retained: T[] = [];
  const created: T[] = [];

  for (const row of incoming) {
    if (incomingIds.has(row.id)) {
      throw new BackupRestoreConflictError(`Duplicate id "${row.id}" in ${sectionName}`);
    }
    incomingIds.add(row.id);
    if (existingIds.has(row.id)) {
      retained.push(row);
    } else {
      created.push(row);
    }
  }

  const removedIds = existingRows.filter((row) => !incomingIds.has(row.id)).map((row) => row.id);
  return { retained, created, removedIds };
}

type V2Domain = NonNullable<BackupV2PayloadInput["domains"]>[number];
type V2Tag = NonNullable<BackupV2PayloadInput["tags"]>[number];
type V2Project = NonNullable<BackupV2PayloadInput["projects"]>[number];
type V2Item = NonNullable<BackupV2PayloadInput["items"]>[number];
type V2Review = NonNullable<BackupV2PayloadInput["reviews"]>[number];
type V2FinanceAccount = NonNullable<BackupV2PayloadInput["financeAccounts"]>[number];

function toDomainUpdateData(row: V2Domain): Prisma.DomainUncheckedUpdateInput {
  return {
    key: row.key,
    name: row.name,
    description: row.description ?? null,
    icon: row.icon ?? null,
    color: row.color ?? "#71717a",
    accent: row.accent ?? null,
    order: row.order ?? 0,
    createdAt: row.createdAt,
  };
}

function toTagUpdateData(row: V2Tag): Prisma.TagUncheckedUpdateInput {
  return {
    name: row.name,
    color: row.color ?? "#71717a",
    createdAt: row.createdAt,
  };
}

function toProjectUpdateData(row: V2Project): Prisma.ProjectUncheckedUpdateInput {
  return {
    name: row.name,
    description: row.description ?? null,
    color: row.color ?? "#71717a",
    icon: row.icon ?? null,
    domainId: row.domainId ?? null,
    status: row.status ?? "active",
    progress: row.progress ?? 0,
    startDate: row.startDate ?? null,
    targetDate: row.targetDate ?? null,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toItemUpdateData(row: V2Item): Prisma.ItemUncheckedUpdateInput {
  return {
    type: row.type,
    title: row.title,
    content: row.content ?? null,
    domainId: row.domainId ?? null,
    projectId: row.projectId ?? null,
    status: row.status ?? "active",
    priority: row.priority ?? 0,
    energy: row.energy ?? 0,
    startDate: row.startDate ?? null,
    dueDate: row.dueDate ?? null,
    scheduledAt: row.scheduledAt ?? null,
    completedAt: row.completedAt ?? null,
    durationMinutes: row.durationMinutes ?? null,
    timeBlockStart: row.timeBlockStart ?? null,
    timeBlockEnd: row.timeBlockEnd ?? null,
    rescheduleCount: row.rescheduleCount ?? 0,
    lastSlipReason: row.lastSlipReason ?? null,
    recurrenceRule: row.recurrenceRule ?? null,
    externalEventId: row.externalEventId ?? null,
    externalCalendarId: row.externalCalendarId ?? null,
    externalEtag: row.externalEtag ?? null,
    metadata: row.metadata ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toReviewUpdateData(row: V2Review): Prisma.ReviewUncheckedUpdateInput {
  return {
    type: row.type,
    date: row.date,
    status: row.status ?? "completed",
    weekStart: row.weekStart ?? null,
    weekEnd: row.weekEnd ?? null,
    wins: row.wins ?? null,
    challenges: row.challenges ?? null,
    learnings: row.learnings ?? null,
    priorities: row.priorities ?? null,
    gratitude: row.gratitude ?? null,
    mood: row.mood ?? null,
    energy: row.energy ?? null,
    notes: row.notes ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toFinanceAccountUpdateData(
  row: V2FinanceAccount,
): Prisma.FinanceAccountUncheckedUpdateInput {
  return {
    name: row.name,
    type: row.type,
    balance: row.balance ?? 0,
    currency: row.currency ?? "VND",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function applyParentSync<T extends { id: string }>(
  plan: ParentSyncPlan<T>,
  updateRow: (row: T) => Promise<unknown>,
  createRows: (rows: T[]) => Promise<unknown>,
): Promise<void> {
  for (const row of plan.retained) {
    await updateRow(row);
  }
  if (plan.created.length > 0) {
    await createRows(plan.created);
  }
}

async function deleteRemovedIds(
  plan: ParentSyncPlan<{ id: string }> | null,
  deleteByIds: (ids: string[]) => Promise<unknown>,
): Promise<void> {
  if (plan && plan.removedIds.length > 0) {
    await deleteByIds(plan.removedIds);
  }
}

async function createIfNonEmpty<T>(
  rows: T[] | undefined,
  createRows: (data: T[]) => Promise<unknown>,
): Promise<void> {
  if (rows?.length) {
    await createRows(rows);
  }
}

async function restoreV1Backup(
  tx: Prisma.TransactionClient,
  body: BackupV1PayloadInput,
): Promise<void> {
  // v1 compatibility: always clear core + cascade tables and never touch Finance*, UserMemory, PendingAction, AgentMessage
  await tx.habitLog.deleteMany();
  await tx.reminder.deleteMany();
  await tx.reviewItem.deleteMany();
  await tx.review.deleteMany();
  await tx.link.deleteMany();
  await tx.tagOnItem.deleteMany();
  await tx.tag.deleteMany();
  await tx.item.deleteMany();
  await tx.project.deleteMany();
  await tx.domain.deleteMany();

  await createIfNonEmpty(body.domains, (data) => tx.domain.createMany({ data }));
  await createIfNonEmpty(body.tags, (data) => tx.tag.createMany({ data }));
  await createIfNonEmpty(body.projects, (data) => tx.project.createMany({ data }));
  await createIfNonEmpty(body.items, (data) => tx.item.createMany({ data }));
  await createIfNonEmpty(body.links, (data) => tx.link.createMany({ data }));
  await createIfNonEmpty(body.reviews, (data) => tx.review.createMany({ data }));
  await createIfNonEmpty(body.habitLogs, (data) => tx.habitLog.createMany({ data }));
}

async function restoreV2Backup(
  tx: Prisma.TransactionClient,
  body: BackupV2PayloadInput,
): Promise<void> {
  const wipeFinanceAccount =
    body.financeAccounts !== undefined && body.financeTransactions !== undefined;
  const syncFinanceAccount = body.financeAccounts !== undefined && !wipeFinanceAccount;

  const wipeTag = body.tags !== undefined && body.tagOnItems !== undefined;
  const syncTag = body.tags !== undefined && !wipeTag;

  const wipeReview = body.reviews !== undefined && body.reviewItems !== undefined;
  const syncReview = body.reviews !== undefined && !wipeReview;

  const wipeItem =
    body.items !== undefined &&
    body.links !== undefined &&
    body.tagOnItems !== undefined &&
    body.habitLogs !== undefined &&
    body.reviewItems !== undefined &&
    body.reminders !== undefined;
  const syncItem = body.items !== undefined && !wipeItem;

  const wipeProject = body.projects !== undefined && wipeItem;
  const syncProject = body.projects !== undefined && !wipeProject;

  const wipeDomain = body.domains !== undefined && wipeProject && wipeItem;
  const syncDomain = body.domains !== undefined && !wipeDomain;

  // Phase 1: Plan synced parents & validate all preserved-child conflicts before any mutation
  let financeAccountPlan: ParentSyncPlan<V2FinanceAccount> | null = null;
  if (syncFinanceAccount && body.financeAccounts !== undefined) {
    financeAccountPlan = planParentSync(
      body.financeAccounts,
      await tx.financeAccount.findMany({ select: { id: true } }),
      "financeAccounts",
    );
    if (financeAccountPlan.removedIds.length > 0) {
      const ref = await tx.financeTransaction.findFirst({
        where: { accountId: { in: financeAccountPlan.removedIds } },
        select: { id: true },
      });
      if (ref) {
        throw new BackupRestoreConflictError(
          "Cannot remove finance accounts referenced by preserved finance transactions",
        );
      }
    }
  }

  let tagPlan: ParentSyncPlan<V2Tag> | null = null;
  if (syncTag && body.tags !== undefined) {
    tagPlan = planParentSync(body.tags, await tx.tag.findMany({ select: { id: true } }), "tags");
    if (tagPlan.removedIds.length > 0) {
      const ref = await tx.tagOnItem.findFirst({
        where: { tagId: { in: tagPlan.removedIds } },
        select: { itemId: true },
      });
      if (ref) {
        throw new BackupRestoreConflictError(
          "Cannot remove tags referenced by preserved tagOnItems",
        );
      }
    }
  }

  let reviewPlan: ParentSyncPlan<V2Review> | null = null;
  if (syncReview && body.reviews !== undefined) {
    reviewPlan = planParentSync(
      body.reviews,
      await tx.review.findMany({ select: { id: true } }),
      "reviews",
    );
    if (reviewPlan.removedIds.length > 0) {
      const ref = await tx.reviewItem.findFirst({
        where: { reviewId: { in: reviewPlan.removedIds } },
        select: { reviewId: true },
      });
      if (ref) {
        throw new BackupRestoreConflictError(
          "Cannot remove reviews referenced by preserved reviewItems",
        );
      }
    }
  }

  let itemPlan: ParentSyncPlan<V2Item> | null = null;
  if (syncItem && body.items !== undefined) {
    itemPlan = planParentSync(
      body.items,
      await tx.item.findMany({ select: { id: true } }),
      "items",
    );
    if (itemPlan.removedIds.length > 0) {
      const ids = itemPlan.removedIds;
      if (
        body.reminders === undefined &&
        (await tx.reminder.findFirst({ where: { itemId: { in: ids } }, select: { id: true } }))
      ) {
        throw new BackupRestoreConflictError(
          "Cannot remove items referenced by preserved reminders",
        );
      }
      if (
        body.tagOnItems === undefined &&
        (await tx.tagOnItem.findFirst({
          where: { itemId: { in: ids } },
          select: { itemId: true },
        }))
      ) {
        throw new BackupRestoreConflictError(
          "Cannot remove items referenced by preserved tagOnItems",
        );
      }
      if (
        body.reviewItems === undefined &&
        (await tx.reviewItem.findFirst({
          where: { itemId: { in: ids } },
          select: { reviewId: true },
        }))
      ) {
        throw new BackupRestoreConflictError(
          "Cannot remove items referenced by preserved reviewItems",
        );
      }
      if (
        body.links === undefined &&
        (await tx.link.findFirst({
          where: { OR: [{ fromId: { in: ids } }, { toId: { in: ids } }] },
          select: { id: true },
        }))
      ) {
        throw new BackupRestoreConflictError("Cannot remove items referenced by preserved links");
      }
      if (
        body.habitLogs === undefined &&
        (await tx.habitLog.findFirst({ where: { itemId: { in: ids } }, select: { id: true } }))
      ) {
        throw new BackupRestoreConflictError(
          "Cannot remove items referenced by preserved habitLogs",
        );
      }
    }
  }

  let projectPlan: ParentSyncPlan<V2Project> | null = null;
  if (syncProject && body.projects !== undefined) {
    projectPlan = planParentSync(
      body.projects,
      await tx.project.findMany({ select: { id: true } }),
      "projects",
    );
    if (projectPlan.removedIds.length > 0 && body.items === undefined) {
      const ref = await tx.item.findFirst({
        where: { projectId: { in: projectPlan.removedIds } },
        select: { id: true },
      });
      if (ref) {
        throw new BackupRestoreConflictError(
          "Cannot remove projects referenced by preserved items",
        );
      }
    }
  }

  let domainPlan: ParentSyncPlan<V2Domain> | null = null;
  if (syncDomain && body.domains !== undefined) {
    domainPlan = planParentSync(
      body.domains,
      await tx.domain.findMany({ select: { id: true } }),
      "domains",
    );
    if (domainPlan.removedIds.length > 0) {
      const ids = domainPlan.removedIds;
      if (
        body.projects === undefined &&
        (await tx.project.findFirst({ where: { domainId: { in: ids } }, select: { id: true } }))
      ) {
        throw new BackupRestoreConflictError(
          "Cannot remove domains referenced by preserved projects",
        );
      }
      if (
        body.items === undefined &&
        (await tx.item.findFirst({ where: { domainId: { in: ids } }, select: { id: true } }))
      ) {
        throw new BackupRestoreConflictError("Cannot remove domains referenced by preserved items");
      }
    }
  }

  // Phase 2: Bulk-delete wiped sections only (child-first)
  if (body.financeTransactions !== undefined) await tx.financeTransaction.deleteMany();
  if (wipeFinanceAccount) await tx.financeAccount.deleteMany();
  if (body.financeBudgets !== undefined) await tx.financeBudget.deleteMany();
  if (body.userMemories !== undefined) await tx.userMemory.deleteMany();
  if (body.pendingActions !== undefined) await tx.pendingAction.deleteMany();
  if (body.agentMessages !== undefined) await tx.agentMessage.deleteMany();

  if (body.habitLogs !== undefined) await tx.habitLog.deleteMany();
  if (body.reminders !== undefined) await tx.reminder.deleteMany();
  if (body.reviewItems !== undefined) await tx.reviewItem.deleteMany();
  if (wipeReview) await tx.review.deleteMany();
  if (body.links !== undefined) await tx.link.deleteMany();
  if (body.tagOnItems !== undefined) await tx.tagOnItem.deleteMany();
  if (wipeTag) await tx.tag.deleteMany();
  if (wipeItem) await tx.item.deleteMany();
  if (wipeProject) await tx.project.deleteMany();
  if (wipeDomain) await tx.domain.deleteMany();

  // Phase 3: Targeted delete of unreferenced removedIds for synced parents (child-first)
  await deleteRemovedIds(itemPlan, (ids) => tx.item.deleteMany({ where: { id: { in: ids } } }));
  await deleteRemovedIds(projectPlan, (ids) =>
    tx.project.deleteMany({ where: { id: { in: ids } } }),
  );
  await deleteRemovedIds(domainPlan, (ids) => tx.domain.deleteMany({ where: { id: { in: ids } } }));
  await deleteRemovedIds(tagPlan, (ids) => tx.tag.deleteMany({ where: { id: { in: ids } } }));
  await deleteRemovedIds(reviewPlan, (ids) => tx.review.deleteMany({ where: { id: { in: ids } } }));
  await deleteRemovedIds(financeAccountPlan, (ids) =>
    tx.financeAccount.deleteMany({ where: { id: { in: ids } } }),
  );

  // Phase 4: Update retained rows & bulk-insert new rows (parent-first)
  if (domainPlan) {
    await applyParentSync(
      domainPlan,
      (row) => tx.domain.update({ where: { id: row.id }, data: toDomainUpdateData(row) }),
      (data) => tx.domain.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.domains, (data) => tx.domain.createMany({ data }));
  }

  if (tagPlan) {
    await applyParentSync(
      tagPlan,
      (row) => tx.tag.update({ where: { id: row.id }, data: toTagUpdateData(row) }),
      (data) => tx.tag.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.tags, (data) => tx.tag.createMany({ data }));
  }

  if (projectPlan) {
    await applyParentSync(
      projectPlan,
      (row) => tx.project.update({ where: { id: row.id }, data: toProjectUpdateData(row) }),
      (data) => tx.project.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.projects, (data) => tx.project.createMany({ data }));
  }

  if (itemPlan) {
    await applyParentSync(
      itemPlan,
      (row) => tx.item.update({ where: { id: row.id }, data: toItemUpdateData(row) }),
      (data) => tx.item.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.items, (data) => tx.item.createMany({ data }));
  }

  await createIfNonEmpty(body.links, (data) => tx.link.createMany({ data }));

  if (reviewPlan) {
    await applyParentSync(
      reviewPlan,
      (row) => tx.review.update({ where: { id: row.id }, data: toReviewUpdateData(row) }),
      (data) => tx.review.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.reviews, (data) => tx.review.createMany({ data }));
  }

  await createIfNonEmpty(body.habitLogs, (data) => tx.habitLog.createMany({ data }));
  await createIfNonEmpty(body.reminders, (data) => tx.reminder.createMany({ data }));
  await createIfNonEmpty(body.tagOnItems, (data) => tx.tagOnItem.createMany({ data }));
  await createIfNonEmpty(body.reviewItems, (data) => tx.reviewItem.createMany({ data }));

  if (financeAccountPlan) {
    await applyParentSync(
      financeAccountPlan,
      (row) =>
        tx.financeAccount.update({
          where: { id: row.id },
          data: toFinanceAccountUpdateData(row),
        }),
      (data) => tx.financeAccount.createMany({ data }),
    );
  } else {
    await createIfNonEmpty(body.financeAccounts, (data) => tx.financeAccount.createMany({ data }));
  }

  await createIfNonEmpty(body.financeTransactions, (data) =>
    tx.financeTransaction.createMany({ data }),
  );
  await createIfNonEmpty(body.financeBudgets, (data) => tx.financeBudget.createMany({ data }));
  await createIfNonEmpty(body.userMemories, (data) => tx.userMemory.createMany({ data }));

  if (body.pendingActions?.length) {
    await tx.pendingAction.createMany({
      data: body.pendingActions.map((action) => ({
        ...action,
        channelRef: toNullableJsonInput(action.channelRef),
        payload: toRequiredJsonInput(action.payload),
      })),
    });
  }

  if (body.agentMessages?.length) {
    await tx.agentMessage.createMany({
      data: body.agentMessages.map((message) => ({
        ...message,
        toolCalls: toNullableJsonInput(message.toolCalls),
      })),
    });
  }
}

function isV1Backup(body: BackupPayloadInput): body is BackupV1PayloadInput {
  return body.version === 1;
}

/**
 * Restores a validated v1 or v2 backup payload inside the active Prisma transaction.
 */
export async function restoreBackupInTransaction(
  tx: Prisma.TransactionClient,
  body: BackupPayloadInput,
): Promise<void> {
  if (isV1Backup(body)) {
    await restoreV1Backup(tx, body);
    return;
  }
  await restoreV2Backup(tx, body);
}
