import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  CLEAN_SLATE_SETTING_ID,
  type CleanSlateActionRow,
  type CleanSlateDbClient,
  type CleanSlateTaskRow,
  applyCleanSlate,
  classifyCleanSlateCandidates,
  computeCleanSlateOffer,
  computeLastActiveAt,
  dismissCleanSlate,
  getCleanSlatePreview,
  undoCleanSlate,
} from "@/lib/services/clean-slate";

interface StoredTestItem extends CleanSlateTaskRow {
  createdAt: Date;
  completedAt: Date | null;
}

interface StoredTestHabitLog {
  id: string;
  createdAt: Date;
}

interface StoredTestMessage {
  id: string;
  role: string;
  createdAt: Date;
}

interface StoredTestSetting {
  id: string;
  value: string;
}

const { mockDb, mockRequireAuth, store } = vi.hoisted(() => {
  const storeData: {
    items: StoredTestItem[];
    actions: CleanSlateActionRow[];
    habitLogs: StoredTestHabitLog[];
    agentMessages: StoredTestMessage[];
    settings: Map<string, StoredTestSetting>;
    users: Array<{ id: string; createdAt: Date }>;
  } = {
    items: [],
    actions: [],
    habitLogs: [],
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
      findFirst: vi.fn(
        async (args: {
          where?: { completedAt: { not: null } };
          orderBy: { createdAt: "desc" } | { completedAt: "desc" };
          select: { createdAt?: true; completedAt?: true };
        }) => {
          if (args.where?.completedAt) {
            const best = pickMaxByDate(storeData.items, (r) => r.completedAt);
            return best ? { completedAt: best.completedAt } : null;
          }
          const best = pickMaxByDate(storeData.items, (r) => r.createdAt);
          return best ? { createdAt: best.createdAt } : null;
        },
      ),
    },
    pendingAction: txClient.pendingAction,
    setting: txClient.setting,
    habitLog: {
      findFirst: vi.fn(async () => {
        const best = pickMaxByDate(storeData.habitLogs, (r) => r.createdAt);
        return best ? { createdAt: best.createdAt } : null;
      }),
    },
    agentMessage: {
      findFirst: vi.fn(async () => {
        const userMsgs = storeData.agentMessages.filter((m) => m.role === "user");
        const best = pickMaxByDate(userMsgs, (r) => r.createdAt);
        return best ? { createdAt: best.createdAt } : null;
      }),
    },
    $transaction: vi.fn(async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient)),
  };

  return {
    store: storeData,
    mockDb: dbMock,
    mockRequireAuth: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as CleanSlateRoute } from "@/routes/api/clean-slate";

const TIMEZONE = "Asia/Ho_Chi_Minh";
const NOW = new Date("2026-12-13T03:00:00.000Z"); // 10:00 ICT (todayStart = 2026-12-12T17:00:00.000Z)
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function makeTask(overrides: Partial<StoredTestItem> & Pick<StoredTestItem, "id">): StoredTestItem {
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

function makeAction(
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

function getCleanSlateHandlers() {
  const server = CleanSlateRoute.options.server as
    | {
        handlers?: {
          GET?: (ctx: { request: Request }) => Promise<Response>;
          POST?: (ctx: { request: Request }) => Promise<Response>;
        };
      }
    | undefined;
  if (!server?.handlers?.GET || !server?.handlers?.POST) {
    throw new Error("CleanSlateRoute handlers missing");
  }
  return { GET: server.handlers.GET, POST: server.handlers.POST };
}

describe("Clean Slate rules and service", () => {
  beforeEach(() => {
    store.items = [];
    store.actions = [];
    store.habitLogs = [];
    store.agentMessages = [];
    store.settings.clear();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "session" });
    vi.clearAllMocks();
  });

  it("classifies soft idle/past tasks and stale actions while keeping real obligations and ignoring recurring tasks", () => {
    const pastDue = new Date("2026-12-10T09:00:00.000Z");
    const todayDue = new Date("2026-12-13T05:00:00.000Z");

    const tasks: CleanSlateTaskRow[] = [
      makeTask({
        id: "soft-idle-undated",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: null,
      }),
      makeTask({
        id: "soft-idle-past",
        updatedAt: new Date(NOW.getTime() - 16 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "soft-idle-today",
        updatedAt: new Date(NOW.getTime() - 16 * DAY_MS),
        dueDate: todayDue,
      }),
      makeTask({
        id: "soft-recent-past",
        updatedAt: new Date(NOW.getTime() - 5 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "hard-past",
        hardDeadline: true,
        updatedAt: new Date(NOW.getTime() - 20 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "promised-past",
        promisedTo: "Minh",
        updatedAt: new Date(NOW.getTime() - 20 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "hard-today",
        hardDeadline: true,
        updatedAt: new Date(NOW.getTime() - 20 * DAY_MS),
        dueDate: todayDue,
      }),
      makeTask({
        id: "recurring-past",
        recurrenceRule: "weekly",
        updatedAt: new Date(NOW.getTime() - 20 * DAY_MS),
        dueDate: pastDue,
      }),
    ];

    const actions: CleanSlateActionRow[] = [
      makeAction({ id: "expired-by-field", expiresAt: new Date(NOW.getTime() - 1000) }),
      makeAction({ id: "stale-by-age", createdAt: new Date(NOW.getTime() - 49 * HOUR_MS) }),
      makeAction({ id: "fresh-action", expiresAt: new Date(NOW.getTime() + 10 * HOUR_MS) }),
    ];

    const res = classifyCleanSlateCandidates(tasks, actions, NOW, TIMEZONE);

    expect(res.snoozeTasks.map((t) => t.id)).toEqual(["soft-idle-undated", "soft-idle-past"]);
    expect(res.clearDateTasks.map((t) => t.id)).toEqual(["soft-recent-past"]);
    expect(res.keepTasks.map((t) => t.id)).toEqual(["hard-past", "promised-past"]);
    expect(res.expireActionRows.map((a) => a.id)).toEqual(["expired-by-field", "stale-by-age"]);
  });

  it("never uses Item.updatedAt when computing lastActiveAt", async () => {
    store.items = [
      makeTask({
        id: "t1",
        createdAt: new Date(NOW.getTime() - 10 * DAY_MS),
        updatedAt: new Date(NOW.getTime() - 1000), // touched by cron
        completedAt: null,
      }),
    ];
    store.agentMessages = [
      { id: "m1", role: "assistant", createdAt: new Date(NOW.getTime() - 1000) },
      { id: "m2", role: "user", createdAt: new Date(NOW.getTime() - 5 * DAY_MS) },
    ];
    store.habitLogs = [{ id: "h1", createdAt: new Date(NOW.getTime() - 4 * DAY_MS) }];

    const last = await computeLastActiveAt(mockDb as unknown as CleanSlateDbClient);
    expect(last?.toISOString()).toBe(new Date(NOW.getTime() - 4 * DAY_MS).toISOString());
  });

  it("evaluates offer conditions: 3+ away days OR 5+ soft tasks, respects 3-day dismiss, and hides when nothing changes", () => {
    expect(
      computeCleanSlateOffer({
        lastActiveAt: new Date(NOW.getTime() - 3 * DAY_MS),
        now: NOW,
        dismissedAt: null,
        snoozeCount: 1,
        clearDateCount: 0,
        expireActionsCount: 0,
      }),
    ).toEqual({ offer: true, awayDays: 3 });

    expect(
      computeCleanSlateOffer({
        lastActiveAt: new Date(NOW.getTime() - 1 * DAY_MS),
        now: NOW,
        dismissedAt: null,
        snoozeCount: 2,
        clearDateCount: 3,
        expireActionsCount: 0,
      }),
    ).toEqual({ offer: true, awayDays: 1 });

    // Dismissed within 3 days hides offer
    expect(
      computeCleanSlateOffer({
        lastActiveAt: new Date(NOW.getTime() - 6 * DAY_MS),
        now: NOW,
        dismissedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        snoozeCount: 5,
        clearDateCount: 0,
        expireActionsCount: 0,
      }),
    ).toEqual({ offer: false, awayDays: 6 });

    // Nothing to change never offers
    expect(
      computeCleanSlateOffer({
        lastActiveAt: new Date(NOW.getTime() - 10 * DAY_MS),
        now: NOW,
        dismissedAt: null,
        snoozeCount: 0,
        clearDateCount: 0,
        expireActionsCount: 0,
      }),
    ).toEqual({ offer: false, awayDays: 10 });
  });

  it("GET preview is strictly read-only and never modifies items, actions, or settings", async () => {
    store.items = [
      makeTask({
        id: "soft-1",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: new Date("2026-12-01T00:00:00.000Z"),
      }),
      makeTask({
        id: "hard-1",
        hardDeadline: true,
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: new Date("2026-12-05T00:00:00.000Z"),
      }),
    ];

    const preview = await getCleanSlatePreview(
      mockDb as unknown as CleanSlateDbClient,
      NOW,
      TIMEZONE,
    );

    expect(preview.offer).toBe(true);
    expect(preview.snooze).toHaveLength(1);
    expect(preview.keep).toHaveLength(1);
    expect(store.items[0].status).toBe("active");
    expect(store.items[1].status).toBe("active");
    expect(store.settings.size).toBe(0);
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.pendingAction.updateMany).not.toHaveBeenCalled();
    expect(mockDb.setting.upsert).not.toHaveBeenCalled();
  });

  it("apply re-checks stale ids (e.g. newly marked hardDeadline) and never changes real obligations or recurring tasks", async () => {
    const pastDue = new Date("2026-12-05T00:00:00.000Z");
    store.items = [
      makeTask({
        id: "soft-snooze",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "soft-clear",
        updatedAt: new Date(NOW.getTime() - 3 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "became-hard",
        hardDeadline: true,
        updatedAt: new Date(NOW.getTime() - 16 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "became-promised",
        promisedTo: "Lan",
        updatedAt: new Date(NOW.getTime() - 3 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({
        id: "recurring",
        recurrenceRule: "daily",
        updatedAt: new Date(NOW.getTime() - 20 * DAY_MS),
        dueDate: pastDue,
      }),
    ];
    store.actions = [
      makeAction({ id: "stale-act", createdAt: new Date(NOW.getTime() - 60 * HOUR_MS) }),
    ];

    const result = await applyCleanSlate(mockDb as unknown as CleanSlateDbClient, NOW, TIMEZONE, {
      snooze: ["soft-snooze", "became-hard", "recurring", "missing-id"],
      clearDate: ["soft-clear", "became-promised"],
      expireActions: ["stale-act"],
    });

    expect(result).toEqual({
      applied: true,
      snoozedCount: 1,
      clearedDateCount: 1,
      expiredActionsCount: 1,
    });
    expect(store.items.find((i) => i.id === "soft-snooze")?.status).toBe("snoozed");
    expect(store.items.find((i) => i.id === "soft-clear")?.dueDate).toBeNull();
    expect(store.items.find((i) => i.id === "became-hard")?.status).toBe("active");
    expect(store.items.find((i) => i.id === "became-promised")?.dueDate).toEqual(pastDue);
    expect(store.items.find((i) => i.id === "recurring")?.status).toBe("active");
    expect(store.actions.find((a) => a.id === "stale-act")?.status).toBe("expired");
  });

  it("round-trips apply -> undo accurately, makes second undo a no-op, and preserves user edits made after apply", async () => {
    const dueA = new Date("2026-12-01T00:00:00.000Z");
    const dueB = new Date("2026-12-09T00:00:00.000Z");
    const userNewDue = new Date("2026-12-22T00:00:00.000Z");

    store.items = [
      makeTask({
        id: "s1",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: dueA,
      }),
      makeTask({
        id: "s2-edited",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
        dueDate: null,
      }),
      makeTask({
        id: "c1",
        updatedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        dueDate: dueB,
      }),
      makeTask({
        id: "c2-edited",
        updatedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        dueDate: dueB,
      }),
    ];
    store.actions = [
      makeAction({ id: "a1", createdAt: new Date(NOW.getTime() - 60 * HOUR_MS) }),
      makeAction({ id: "a2-edited", createdAt: new Date(NOW.getTime() - 60 * HOUR_MS) }),
    ];

    await applyCleanSlate(mockDb as unknown as CleanSlateDbClient, NOW, TIMEZONE, {
      snooze: ["s1", "s2-edited"],
      clearDate: ["c1", "c2-edited"],
      expireActions: ["a1", "a2-edited"],
    });

    // Simulate user editing s2-edited, c2-edited, and a2-edited after apply
    store.items.find((i) => i.id === "s2-edited")!.status = "done";
    store.items.find((i) => i.id === "c2-edited")!.dueDate = userNewDue;
    store.actions.find((a) => a.id === "a2-edited")!.status = "approved";

    const firstUndo = await undoCleanSlate(mockDb as unknown as CleanSlateDbClient);
    expect(firstUndo).toEqual({ undone: true, restoredItems: 2, restoredActions: 1 });

    expect(store.items.find((i) => i.id === "s1")?.status).toBe("active");
    expect(store.items.find((i) => i.id === "s1")?.dueDate).toEqual(dueA);
    expect(store.items.find((i) => i.id === "c1")?.dueDate).toEqual(dueB);
    expect(store.actions.find((a) => a.id === "a1")?.status).toBe("pending");

    // User edits preserved
    expect(store.items.find((i) => i.id === "s2-edited")?.status).toBe("done");
    expect(store.items.find((i) => i.id === "c2-edited")?.dueDate).toEqual(userNewDue);
    expect(store.actions.find((a) => a.id === "a2-edited")?.status).toBe("approved");

    // Second undo is a safe no-op
    const secondUndo = await undoCleanSlate(mockDb as unknown as CleanSlateDbClient);
    expect(secondUndo).toEqual({ undone: false, restoredItems: 0, restoredActions: 0 });
  });

  it("dismiss hides the offer for 3 days while preserving lastApplied", async () => {
    store.items = [
      makeTask({
        id: "soft-1",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
      }),
    ];
    await dismissCleanSlate(mockDb as unknown as CleanSlateDbClient, NOW);

    const withinWindow = await getCleanSlatePreview(
      mockDb as unknown as CleanSlateDbClient,
      new Date(NOW.getTime() + 2 * DAY_MS),
      TIMEZONE,
    );
    expect(withinWindow.offer).toBe(false);

    const afterWindow = await getCleanSlatePreview(
      mockDb as unknown as CleanSlateDbClient,
      new Date(NOW.getTime() + 4 * DAY_MS),
      TIMEZONE,
    );
    expect(afterWindow.offer).toBe(true);
    expect(store.settings.get(CLEAN_SLATE_SETTING_ID)?.value).toContain("dismissedAt");
  });

  it("enforces auth and Zod validation on /api/clean-slate GET and POST", async () => {
    const { GET, POST } = getCleanSlateHandlers();

    mockRequireAuth.mockResolvedValueOnce(null);
    const unauthRes = await GET({ request: new Request("http://localhost/api/clean-slate") });
    expect(unauthRes.status).toBe(401);

    mockRequireAuth.mockResolvedValueOnce(null);
    const unauthPost = await POST({
      request: new Request("http://localhost/api/clean-slate", {
        method: "POST",
        body: JSON.stringify({ action: "dismiss" }),
      }),
    });
    expect(unauthPost.status).toBe(401);

    const badPost = await POST({
      request: new Request("http://localhost/api/clean-slate", {
        method: "POST",
        body: JSON.stringify({ action: "unknown" }),
      }),
    });
    expect(badPost.status).toBe(400);

    const okGet = await GET({ request: new Request("http://localhost/api/clean-slate") });
    expect(okGet.status).toBe(200);
    const json = (await okGet.json()) as { offer: boolean; snooze: unknown[] };
    expect(json.offer).toBe(false);
    expect(json.snooze).toEqual([]);
  });
});
