import { vi } from "vite-plus/test";
import type { CleanSlateActionRow, CleanSlateTaskRow } from "@/lib/services/clean-slate";

// Stateful in-memory Prisma mock for the Clean Slate service, shared by Clean Slate tests.
// Load it inside vi.hoisted: `await vi.hoisted(async () => (await import("./helpers/clean-slate-store")).createCleanSlateStore())`.

export interface StoredTestItem extends CleanSlateTaskRow {
  createdAt: Date;
  completedAt: Date | null;
}

export interface StoredTestHabitLog {
  id: string;
  createdAt: Date;
}

export interface StoredTestMessage {
  id: string;
  role: string;
  createdAt: Date;
}

export interface StoredTestSetting {
  id: string;
  value: string;
}

export function createCleanSlateStore() {
  const storeData: {
    items: StoredTestItem[];
    actions: CleanSlateActionRow[];
    habitLogs: StoredTestHabitLog[];
    checkIns: StoredTestHabitLog[];
    agentMessages: StoredTestMessage[];
    settings: Map<string, StoredTestSetting>;
    users: Array<{ id: string; createdAt: Date }>;
  } = {
    items: [],
    actions: [],
    habitLogs: [],
    checkIns: [],
    agentMessages: [],
    settings: new Map(),
    users: [{ id: "user-1", createdAt: new Date("2026-01-01T00:00:00.000Z") }],
  };

  function pickMaxByDate<T>(rows: T[], getDate: (r: T) => Date | null): T | null {
    let best: T | null = null;
    let bestMs = -Infinity;
    for (const row of rows) {
      const d = getDate(row);
      if (!d) continue;
      const ms = d.getTime();
      if (ms > bestMs) {
        bestMs = ms;
        best = row;
      }
    }
    return best;
  }

  function latest<T, K extends keyof T & string>(rows: T[], field: K): Array<Pick<T, K>> {
    const best = pickMaxByDate(rows, (r) => r[field] as Date | null);
    return best ? [{ [field]: best[field] } as Pick<T, K>] : [];
  }

  const txClient = {
    item: {
      findMany: vi.fn(async ({ where }: { where: { type: string; status: string } }) =>
        storeData.items
          .filter((i) => i.type === where.type && i.status === where.status)
          .map((i) => ({ ...i })),
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = storeData.items.find((i) => i.id === where.id);
        return found ? { id: found.id, status: found.status, dueDate: found.dueDate } : null;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { status?: string; dueDate?: Date | null };
        }) => {
          const found = storeData.items.find((i) => i.id === where.id);
          if (!found) throw new Error(`Item ${where.id} not found`);
          if (data.status !== undefined) found.status = data.status;
          if (data.dueDate !== undefined) found.dueDate = data.dueDate;
          return { ...found };
        },
      ),
    },
    pendingAction: {
      findMany: vi.fn(async ({ where }: { where: { status: string } }) =>
        storeData.actions.filter((a) => a.status === where.status).map((a) => ({ ...a })),
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string | { in: string[] }; status: string };
          data: { status: string };
        }) => {
          const targetIds =
            typeof where.id === "string" ? new Set([where.id]) : new Set(where.id.in);
          let count = 0;
          for (const action of storeData.actions) {
            if (targetIds.has(action.id) && action.status === where.status) {
              action.status = data.status;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    setting: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = storeData.settings.get(where.id);
        return row ? { ...row } : null;
      }),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { id: string };
          update: { value: string };
          create: { id: string; value: string };
        }) => {
          const existing = storeData.settings.get(where.id);
          const next = existing
            ? { id: where.id, value: update.value }
            : { id: create.id, value: create.value };
          storeData.settings.set(where.id, next);
          return { ...next };
        },
      ),
    },
  };

  const dbMock = {
    user: {
      findFirst: vi.fn(async () => storeData.users[0] ?? null),
    },
    item: {
      ...txClient.item,
      // Task queries filter by type; activity reads (getActivityTimestamps, latestOnly) select one date.
      findMany: vi.fn(
        async (args: {
          where: { type?: string; status?: string };
          select?: { createdAt?: true; completedAt?: true };
        }) => {
          if (args.where.type)
            return txClient.item.findMany(args as { where: { type: string; status: string } });
          return args.select?.completedAt
            ? latest(storeData.items, "completedAt")
            : latest(storeData.items, "createdAt");
        },
      ),
    },
    pendingAction: txClient.pendingAction,
    setting: txClient.setting,
    habitLog: { findMany: vi.fn(async () => latest(storeData.habitLogs, "createdAt")) },
    checkIn: { findMany: vi.fn(async () => latest(storeData.checkIns, "createdAt")) },
    agentMessage: {
      findMany: vi.fn(async () =>
        latest(
          storeData.agentMessages.filter((m) => m.role === "user"),
          "createdAt",
        ),
      ),
    },
    $transaction: vi.fn(async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient)),
  };

  return { store: storeData, mockDb: dbMock };
}

export const TIMEZONE = "Asia/Ho_Chi_Minh";
export const NOW = new Date("2026-12-13T03:00:00.000Z"); // 10:00 ICT (todayStart = 2026-12-12T17:00:00.000Z)
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

export function makeTask(
  overrides: Partial<StoredTestItem> & Pick<StoredTestItem, "id">,
): StoredTestItem {
  return {
    type: "task",
    title: `Task ${overrides.id}`,
    status: "active",
    hardDeadline: false,
    promisedTo: null,
    recurrenceRule: null,
    dueDate: null,
    createdAt: new Date(NOW.getTime() - 20 * DAY_MS),
    updatedAt: new Date(NOW.getTime() - 2 * DAY_MS),
    completedAt: null,
    ...overrides,
  };
}

export function makeAction(
  overrides: Partial<CleanSlateActionRow> & Pick<CleanSlateActionRow, "id">,
): CleanSlateActionRow {
  return {
    actionType: "reschedule",
    summary: `Action ${overrides.id}`,
    status: "pending",
    expiresAt: null,
    createdAt: new Date(NOW.getTime() - 10 * HOUR_MS),
    ...overrides,
  };
}
