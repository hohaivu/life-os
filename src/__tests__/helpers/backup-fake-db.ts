import { Prisma } from "@prisma/client";
import { vi } from "vite-plus/test";
import {
  BACKED_UP_MODELS,
  EXCLUDED_MODELS,
  type BackedUpModel,
  type ExcludedModel,
} from "./backup-fixtures";

type ModelName = BackedUpModel | ExcludedModel;
type Row = Record<string, unknown>;

interface WhereFilter {
  id?: { in: string[] };
  accountId?: { in: string[] };
  itemId?: { in: string[] };
  tagId?: { in: string[] };
  reviewId?: { in: string[] };
  domainId?: { in: string[] };
  projectId?: { in: string[] };
  OR?: WhereFilter[];
}

const DATE_FIELDS = new Set([
  "createdAt",
  "updatedAt",
  "date",
  "occurredAt",
  "remindAt",
  "startDate",
  "dueDate",
  "scheduledAt",
  "completedAt",
  "timeBlockStart",
  "timeBlockEnd",
  "weekStart",
  "weekEnd",
  "sentAt",
  "expiresAt",
  "resolvedAt",
  "startedAt",
  "endedAt",
]);

const DECIMAL_FIELDS = new Set(["balance", "limitAmount", "amount"]);

const MODELS_WITH_UPDATED_AT = new Set<ModelName>([
  "project",
  "item",
  "review",
  "financeAccount",
  "financeBudget",
  "financeTransaction",
  "userMemory",
  "pendingAction",
]);

const MODELS_WITH_CREATED_AT = new Set<ModelName>([
  "domain",
  "project",
  "item",
  "link",
  "tag",
  "review",
  "habitLog",
  "reminder",
  "financeAccount",
  "financeBudget",
  "financeTransaction",
  "userMemory",
  "pendingAction",
  "agentMessage",
  "checkIn",
]);

const MODEL_DEFAULTS: Partial<Record<ModelName, Row>> = {
  domain: { description: null, icon: null, color: "#71717a", accent: null, order: 0 },
  tag: { color: "#71717a" },
  project: {
    description: null,
    color: "#71717a",
    icon: null,
    domainId: null,
    status: "active",
    progress: 0,
    startDate: null,
    targetDate: null,
    completedAt: null,
  },
  item: {
    content: null,
    domainId: null,
    projectId: null,
    status: "active",
    priority: 0,
    energy: 0,
    startDate: null,
    dueDate: null,
    scheduledAt: null,
    completedAt: null,
    durationMinutes: null,
    timeBlockStart: null,
    timeBlockEnd: null,
    rescheduleCount: 0,
    lastSlipReason: null,
    recurrenceRule: null,
    externalEventId: null,
    externalCalendarId: null,
    externalEtag: null,
    metadata: null,
  },
  link: { type: "related", note: null },
  review: {
    status: "completed",
    weekStart: null,
    weekEnd: null,
    wins: null,
    challenges: null,
    learnings: null,
    priorities: null,
    gratitude: null,
    mood: null,
    energy: null,
    notes: null,
  },
  reviewItem: { note: null },
  habitLog: { value: 1, note: null },
  reminder: { type: "notification", channel: "slack", sent: false, sentAt: null },
  financeAccount: { balance: new Prisma.Decimal(0), currency: "VND" },
  financeBudget: { currency: "VND" },
  financeTransaction: {
    currency: "VND",
    note: null,
    accountId: null,
    projectId: null,
    recurringRule: null,
  },
  userMemory: { confidence: 1.0 },
  pendingAction: {
    channelRef: null,
    status: "pending",
    expiresAt: null,
    resolvedAt: null,
    resolvedBy: null,
    error: null,
  },
  agentMessage: { toolCalls: null },
};

function cloneValue(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof Prisma.Decimal) return new Prisma.Decimal(value.toString());
  if (Array.isArray(value)) return value.map(cloneValue);
  const out: Row = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = cloneValue(v);
  }
  return out;
}

function normalizePersistedValue(key: string, value: unknown): unknown {
  if (value === Prisma.DbNull || value === Prisma.JsonNull) return null;
  if (value === undefined) return undefined;
  if (DATE_FIELDS.has(key)) {
    if (value === null) return null;
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value === "string") return new Date(value);
  }
  if (DECIMAL_FIELDS.has(key) && value !== null) {
    if (value instanceof Prisma.Decimal) return new Prisma.Decimal(value.toString());
    if (typeof value === "string" || typeof value === "number") return new Prisma.Decimal(value);
  }
  return cloneValue(value);
}

function materializeCreateRow(model: ModelName, input: Row): Row {
  const defaults = MODEL_DEFAULTS[model] ?? {};
  const now = new Date();
  const row: Row = {};

  for (const [k, v] of Object.entries(defaults)) {
    row[k] = cloneValue(v);
  }
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) {
      row[k] = normalizePersistedValue(k, v);
    }
  }
  if (MODELS_WITH_CREATED_AT.has(model) && row.createdAt === undefined) {
    row.createdAt = new Date(now.getTime());
  }
  if (MODELS_WITH_UPDATED_AT.has(model) && row.updatedAt === undefined) {
    row.updatedAt = new Date(now.getTime());
  }
  return row;
}

function matchesWhere(row: Row, where?: WhereFilter): boolean {
  if (!where) return true;
  if (where.OR) return where.OR.some((clause) => matchesWhere(row, clause));

  const keys: Array<keyof Omit<WhereFilter, "OR">> = [
    "id",
    "accountId",
    "itemId",
    "tagId",
    "reviewId",
    "domainId",
    "projectId",
  ];
  for (const key of keys) {
    const cond = where[key];
    if (cond) {
      const val = row[key];
      if (typeof val !== "string" || !cond.in.includes(val)) return false;
    }
  }
  return true;
}

function applySelect(row: Row, select?: Record<string, boolean>): Row {
  if (!select) return cloneValue(row) as Row;
  const out: Row = {};
  for (const [key, enabled] of Object.entries(select)) {
    if (enabled) out[key] = cloneValue(row[key]);
  }
  return out;
}

function createEmptyTables(): Record<ModelName, Row[]> {
  const tables = {} as Record<ModelName, Row[]>;
  for (const name of [...BACKED_UP_MODELS, ...EXCLUDED_MODELS]) {
    tables[name] = [];
  }
  return tables;
}

function cloneTables(source: Record<ModelName, Row[]>): Record<ModelName, Row[]> {
  const copy = {} as Record<ModelName, Row[]>;
  for (const name of [...BACKED_UP_MODELS, ...EXCLUDED_MODELS]) {
    copy[name] = source[name].map((row) => cloneValue(row) as Row);
  }
  return copy;
}

function applyFkCascades(
  tables: Record<ModelName, Row[]>,
  model: ModelName,
  removedIds: Set<string>,
): void {
  if (removedIds.size === 0) return;
  if (model === "financeAccount") {
    for (const tx of tables.financeTransaction) {
      if (typeof tx.accountId === "string" && removedIds.has(tx.accountId)) {
        tx.accountId = null;
      }
    }
  } else if (model === "item") {
    tables.reminder = tables.reminder.filter((r) => !removedIds.has(String(r.itemId)));
    tables.tagOnItem = tables.tagOnItem.filter((r) => !removedIds.has(String(r.itemId)));
    tables.reviewItem = tables.reviewItem.filter((r) => !removedIds.has(String(r.itemId)));
    tables.habitLog = tables.habitLog.filter((r) => !removedIds.has(String(r.itemId)));
    tables.link = tables.link.filter(
      (r) => !removedIds.has(String(r.fromId)) && !removedIds.has(String(r.toId)),
    );
  } else if (model === "tag") {
    tables.tagOnItem = tables.tagOnItem.filter((r) => !removedIds.has(String(r.tagId)));
  } else if (model === "review") {
    tables.reviewItem = tables.reviewItem.filter((r) => !removedIds.has(String(r.reviewId)));
  } else if (model === "project") {
    for (const item of tables.item) {
      if (typeof item.projectId === "string" && removedIds.has(item.projectId)) {
        item.projectId = null;
      }
    }
  } else if (model === "domain") {
    for (const proj of tables.project) {
      if (typeof proj.domainId === "string" && removedIds.has(proj.domainId)) {
        proj.domainId = null;
      }
    }
    for (const item of tables.item) {
      if (typeof item.domainId === "string" && removedIds.has(item.domainId)) {
        item.domainId = null;
      }
    }
  }
}

export function createStatefulBackupDb() {
  let activeTables = createEmptyTables();

  function buildDelegates(getTables: () => Record<ModelName, Row[]>) {
    const makeModelDelegate = (model: ModelName) => ({
      findMany: vi.fn(async (args?: { select?: Record<string, boolean>; where?: WhereFilter }) =>
        getTables()
          [model].filter((row) => matchesWhere(row, args?.where))
          .map((row) => applySelect(row, args?.select)),
      ),
      findFirst: vi.fn(async (args?: { select?: Record<string, boolean>; where?: WhereFilter }) => {
        const found = getTables()[model].find((row) => matchesWhere(row, args?.where));
        return found ? applySelect(found, args?.select) : null;
      }),
      deleteMany: vi.fn(async (args?: { where?: WhereFilter }) => {
        const tables = getTables();
        const removedIds = new Set<string>();
        const kept: Row[] = [];
        for (const row of tables[model]) {
          if (matchesWhere(row, args?.where)) {
            if (typeof row.id === "string") removedIds.add(row.id);
          } else {
            kept.push(row);
          }
        }
        const count = tables[model].length - kept.length;
        tables[model] = kept;
        applyFkCascades(tables, model, removedIds);
        return { count };
      }),
      createMany: vi.fn(async (args: { data: Row[] }) => {
        const tables = getTables();
        const created = args.data.map((row) => materializeCreateRow(model, row));
        tables[model].push(...created);
        return { count: created.length };
      }),
      update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
        const tables = getTables();
        const idx = tables[model].findIndex((row) => row.id === args.where.id);
        if (idx === -1) throw new Error(`${model} ${args.where.id} not found`);
        const nextRow: Row = { ...tables[model][idx] };
        for (const [k, v] of Object.entries(args.data)) {
          if (v !== undefined) nextRow[k] = normalizePersistedValue(k, v);
        }
        if (MODELS_WITH_UPDATED_AT.has(model) && args.data.updatedAt === undefined) {
          nextRow.updatedAt = new Date();
        }
        tables[model][idx] = nextRow;
        return cloneValue(nextRow);
      }),
    });

    const delegates = {} as Record<ModelName, ReturnType<typeof makeModelDelegate>>;
    for (const model of [...BACKED_UP_MODELS, ...EXCLUDED_MODELS]) {
      delegates[model] = makeModelDelegate(model);
    }
    return delegates;
  }

  let txTables: Record<ModelName, Row[]> | null = null;
  const rootDelegates = buildDelegates(() => activeTables);
  const txDelegates = buildDelegates(() => txTables ?? activeTables);

  return {
    ...rootDelegates,
    $transaction: vi.fn(async (cb: (tx: typeof txDelegates) => Promise<unknown>) => {
      txTables = cloneTables(activeTables);
      try {
        const result = await cb(txDelegates);
        activeTables = txTables;
        return result;
      } finally {
        txTables = null;
      }
    }),
    seed(snapshot: Partial<Record<ModelName, Row[]>>) {
      activeTables = createEmptyTables();
      for (const [model, rows] of Object.entries(snapshot)) {
        if (rows) {
          activeTables[model as ModelName] = rows.map((row) => cloneValue(row) as Row);
        }
      }
    },
    snapshot(): Record<ModelName, Row[]> {
      return cloneTables(activeTables);
    },
  };
}

export type StatefulBackupDb = ReturnType<typeof createStatefulBackupDb>;
