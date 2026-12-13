import { Prisma } from "@prisma/client";
import type {
  BackupJsonValue,
  BackupPayloadInput,
  BackupV1PayloadInput,
  BackupV2PayloadInput,
} from "@/lib/backup-schema";

export const CORE_DATA_DELETE_ORDER = [
  "habitLog",
  "reminder",
  "reviewItem",
  "review",
  "link",
  "tagOnItem",
  "tag",
  "item",
  "project",
  "domain",
] as const;

export const EXTENDED_DATA_DELETE_ORDER = [
  "financeTransaction",
  "financeAccount",
  "financeBudget",
  "userMemory",
  "pendingAction",
  "agentMessage",
  "checkIn",
  "focusSession",
] as const;

type DeletableModel =
  | (typeof CORE_DATA_DELETE_ORDER)[number]
  | (typeof EXTENDED_DATA_DELETE_ORDER)[number];

type BackupModelDeleteClient = Record<
  DeletableModel,
  { deleteMany: () => Prisma.PrismaPromise<Prisma.BatchPayload> }
>;

export function deleteModelRows(client: BackupModelDeleteClient, model: DeletableModel) {
  return client[model].deleteMany();
}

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

interface PreservedChildCheck {
  when?: boolean;
  hasRef: (removedIds: string[]) => Promise<unknown>;
  message: string;
}

async function planAndValidateParentSync<T extends { id: string }>(
  shouldSync: boolean,
  incoming: T[] | undefined,
  fetchExistingIds: () => Promise<Array<{ id: string }>>,
  sectionName: string,
  conflictChecks: PreservedChildCheck[],
): Promise<ParentSyncPlan<T> | null> {
  if (!shouldSync || incoming === undefined) return null;
  const plan = planParentSync(incoming, await fetchExistingIds(), sectionName);
  if (plan.removedIds.length > 0) {
    for (const check of conflictChecks) {
      if ((check.when ?? true) && (await check.hasRef(plan.removedIds))) {
        throw new BackupRestoreConflictError(check.message);
      }
    }
  }
  return plan;
}

async function restoreParentRows<T extends { id: string }>(
  plan: ParentSyncPlan<T> | null,
  rows: T[] | undefined,
  updateRow: (row: T) => Promise<unknown>,
  createRows: (data: T[]) => Promise<unknown>,
): Promise<void> {
  if (!plan) {
    await createIfNonEmpty(rows, createRows);
    return;
  }
  for (const row of plan.retained) {
    await updateRow(row);
  }
  await createIfNonEmpty(plan.created, createRows);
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
  for (const model of CORE_DATA_DELETE_ORDER) {
    await deleteModelRows(tx, model);
  }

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
  const financeAccountPlan = await planAndValidateParentSync(
    syncFinanceAccount,
    body.financeAccounts,
    () => tx.financeAccount.findMany({ select: { id: true } }),
    "financeAccounts",
    [
      {
        hasRef: (ids) =>
          tx.financeTransaction.findFirst({
            where: { accountId: { in: ids } },
            select: { id: true },
          }),
        message: "Cannot remove finance accounts referenced by preserved finance transactions",
      },
    ],
  );

  const tagPlan = await planAndValidateParentSync(
    syncTag,
    body.tags,
    () => tx.tag.findMany({ select: { id: true } }),
    "tags",
    [
      {
        hasRef: (ids) =>
          tx.tagOnItem.findFirst({ where: { tagId: { in: ids } }, select: { itemId: true } }),
        message: "Cannot remove tags referenced by preserved tagOnItems",
      },
    ],
  );

  const reviewPlan = await planAndValidateParentSync(
    syncReview,
    body.reviews,
    () => tx.review.findMany({ select: { id: true } }),
    "reviews",
    [
      {
        hasRef: (ids) =>
          tx.reviewItem.findFirst({ where: { reviewId: { in: ids } }, select: { reviewId: true } }),
        message: "Cannot remove reviews referenced by preserved reviewItems",
      },
    ],
  );

  const itemPlan = await planAndValidateParentSync(
    syncItem,
    body.items,
    () => tx.item.findMany({ select: { id: true } }),
    "items",
    [
      {
        when: body.reminders === undefined,
        hasRef: (ids) =>
          tx.reminder.findFirst({ where: { itemId: { in: ids } }, select: { id: true } }),
        message: "Cannot remove items referenced by preserved reminders",
      },
      {
        when: body.tagOnItems === undefined,
        hasRef: (ids) =>
          tx.tagOnItem.findFirst({ where: { itemId: { in: ids } }, select: { itemId: true } }),
        message: "Cannot remove items referenced by preserved tagOnItems",
      },
      {
        when: body.reviewItems === undefined,
        hasRef: (ids) =>
          tx.reviewItem.findFirst({ where: { itemId: { in: ids } }, select: { reviewId: true } }),
        message: "Cannot remove items referenced by preserved reviewItems",
      },
      {
        when: body.links === undefined,
        hasRef: (ids) =>
          tx.link.findFirst({
            where: { OR: [{ fromId: { in: ids } }, { toId: { in: ids } }] },
            select: { id: true },
          }),
        message: "Cannot remove items referenced by preserved links",
      },
      {
        when: body.habitLogs === undefined,
        hasRef: (ids) =>
          tx.habitLog.findFirst({ where: { itemId: { in: ids } }, select: { id: true } }),
        message: "Cannot remove items referenced by preserved habitLogs",
      },
    ],
  );

  const projectPlan = await planAndValidateParentSync(
    syncProject,
    body.projects,
    () => tx.project.findMany({ select: { id: true } }),
    "projects",
    [
      {
        when: body.items === undefined,
        hasRef: (ids) =>
          tx.item.findFirst({ where: { projectId: { in: ids } }, select: { id: true } }),
        message: "Cannot remove projects referenced by preserved items",
      },
    ],
  );

  const domainPlan = await planAndValidateParentSync(
    syncDomain,
    body.domains,
    () => tx.domain.findMany({ select: { id: true } }),
    "domains",
    [
      {
        when: body.projects === undefined,
        hasRef: (ids) =>
          tx.project.findFirst({ where: { domainId: { in: ids } }, select: { id: true } }),
        message: "Cannot remove domains referenced by preserved projects",
      },
      {
        when: body.items === undefined,
        hasRef: (ids) =>
          tx.item.findFirst({ where: { domainId: { in: ids } }, select: { id: true } }),
        message: "Cannot remove domains referenced by preserved items",
      },
    ],
  );

  // Phase 2: Bulk-delete wiped sections only (child-first)
  if (body.financeTransactions !== undefined) await tx.financeTransaction.deleteMany();
  if (wipeFinanceAccount) await tx.financeAccount.deleteMany();
  if (body.financeBudgets !== undefined) await tx.financeBudget.deleteMany();
  if (body.userMemories !== undefined) await tx.userMemory.deleteMany();
  if (body.pendingActions !== undefined) await tx.pendingAction.deleteMany();
  if (body.agentMessages !== undefined) await tx.agentMessage.deleteMany();
  if (body.checkIns !== undefined) await tx.checkIn.deleteMany();
  if (body.focusSessions !== undefined) await tx.focusSession.deleteMany();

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
  await restoreParentRows(
    domainPlan,
    body.domains,
    (row) => tx.domain.update({ where: { id: row.id }, data: toDomainUpdateData(row) }),
    (data) => tx.domain.createMany({ data }),
  );
  await restoreParentRows(
    tagPlan,
    body.tags,
    (row) => tx.tag.update({ where: { id: row.id }, data: toTagUpdateData(row) }),
    (data) => tx.tag.createMany({ data }),
  );
  await restoreParentRows(
    projectPlan,
    body.projects,
    (row) => tx.project.update({ where: { id: row.id }, data: toProjectUpdateData(row) }),
    (data) => tx.project.createMany({ data }),
  );
  await restoreParentRows(
    itemPlan,
    body.items,
    (row) => tx.item.update({ where: { id: row.id }, data: toItemUpdateData(row) }),
    (data) => tx.item.createMany({ data }),
  );

  await createIfNonEmpty(body.links, (data) => tx.link.createMany({ data }));

  await restoreParentRows(
    reviewPlan,
    body.reviews,
    (row) => tx.review.update({ where: { id: row.id }, data: toReviewUpdateData(row) }),
    (data) => tx.review.createMany({ data }),
  );

  await createIfNonEmpty(body.habitLogs, (data) => tx.habitLog.createMany({ data }));
  await createIfNonEmpty(body.reminders, (data) => tx.reminder.createMany({ data }));
  await createIfNonEmpty(body.tagOnItems, (data) => tx.tagOnItem.createMany({ data }));
  await createIfNonEmpty(body.reviewItems, (data) => tx.reviewItem.createMany({ data }));

  await restoreParentRows(
    financeAccountPlan,
    body.financeAccounts,
    (row) =>
      tx.financeAccount.update({
        where: { id: row.id },
        data: toFinanceAccountUpdateData(row),
      }),
    (data) => tx.financeAccount.createMany({ data }),
  );

  await createIfNonEmpty(body.financeTransactions, (data) =>
    tx.financeTransaction.createMany({ data }),
  );
  await createIfNonEmpty(body.financeBudgets, (data) => tx.financeBudget.createMany({ data }));
  await createIfNonEmpty(body.userMemories, (data) => tx.userMemory.createMany({ data }));

  await createIfNonEmpty(body.pendingActions, (rows) =>
    tx.pendingAction.createMany({
      data: rows.map((action) => ({
        ...action,
        channelRef: toNullableJsonInput(action.channelRef),
        payload: toRequiredJsonInput(action.payload),
      })),
    }),
  );

  await createIfNonEmpty(body.agentMessages, (rows) =>
    tx.agentMessage.createMany({
      data: rows.map((message) => ({
        ...message,
        toolCalls: toNullableJsonInput(message.toolCalls),
      })),
    }),
  );
  await createIfNonEmpty(body.checkIns, (data) => tx.checkIn.createMany({ data }));
  await createIfNonEmpty(body.focusSessions, (data) => tx.focusSession.createMany({ data }));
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
