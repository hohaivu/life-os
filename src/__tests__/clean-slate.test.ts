import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  CLEAN_SLATE_SETTING_ID,
  type CleanSlateActionRow,
  type CleanSlateTaskRow,
  applyCleanSlate,
  classifyCleanSlateCandidates,
  computeCleanSlateOffer,
  computeLastActiveAt,
  dismissCleanSlate,
  getCleanSlatePreview,
  undoCleanSlate,
} from "@/lib/services/clean-slate";

const { mockDb, store } = await vi.hoisted(async () =>
  (await import("./helpers/clean-slate-store")).createCleanSlateStore(),
);
const mockRequireAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as CleanSlateRoute } from "@/routes/api/clean-slate";
import { DAY_MS, HOUR_MS, makeAction, makeTask, NOW, TIMEZONE } from "./helpers/clean-slate-store";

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
    store.checkIns = [];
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

  it("snoozes by idleDays: 7 catches an 8-day idle task the default leaves; no opts equals 14", () => {
    const pastDue = new Date("2026-12-10T09:00:00.000Z");
    const tasks: CleanSlateTaskRow[] = [
      makeTask({ id: "idle-8", updatedAt: new Date(NOW.getTime() - 8 * DAY_MS) }),
      makeTask({
        id: "idle-8-past",
        updatedAt: new Date(NOW.getTime() - 8 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({ id: "idle-15", updatedAt: new Date(NOW.getTime() - 15 * DAY_MS) }),
    ];

    const byDefault = classifyCleanSlateCandidates(tasks, [], NOW, TIMEZONE);
    expect(byDefault).toEqual(
      classifyCleanSlateCandidates(tasks, [], NOW, TIMEZONE, { idleDays: 14 }),
    );
    expect(byDefault.snoozeTasks.map((t) => t.id)).toEqual(["idle-15"]);
    expect(byDefault.clearDateTasks.map((t) => t.id)).toEqual(["idle-8-past"]);

    const week = classifyCleanSlateCandidates(tasks, [], NOW, TIMEZONE, { idleDays: 7 });
    expect(week.snoozeTasks.map((t) => t.id)).toEqual(["idle-8", "idle-8-past", "idle-15"]);
    expect(week.clearDateTasks).toEqual([]);
  });

  it.each([7, 14, 30, 90])(
    "keeps obligations and recurring tasks out of change buckets at idleDays %i",
    (idleDays) => {
      const pastDue = new Date("2026-12-10T09:00:00.000Z");
      const idle = new Date(NOW.getTime() - 100 * DAY_MS);
      const tasks: CleanSlateTaskRow[] = [
        makeTask({ id: "hard", hardDeadline: true, updatedAt: idle, dueDate: pastDue }),
        makeTask({ id: "promised", promisedTo: "Minh", updatedAt: idle }),
        makeTask({ id: "recurring", recurrenceRule: "weekly", updatedAt: idle, dueDate: pastDue }),
      ];

      const res = classifyCleanSlateCandidates(tasks, [], NOW, TIMEZONE, { idleDays });
      expect(res.snoozeTasks).toEqual([]);
      expect(res.clearDateTasks).toEqual([]);
    },
  );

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

    const last = await computeLastActiveAt(mockDb as unknown as PrismaClient);
    expect(last?.toISOString()).toBe(new Date(NOW.getTime() - 4 * DAY_MS).toISOString());
  });

  it("counts a check-in as activity for computeLastActiveAt", async () => {
    store.habitLogs = [{ id: "h1", createdAt: new Date(NOW.getTime() - 4 * DAY_MS) }];
    store.checkIns = [{ id: "c1", createdAt: new Date(NOW.getTime() - 2 * DAY_MS) }];

    const last = await computeLastActiveAt(mockDb as unknown as PrismaClient);
    expect(last?.toISOString()).toBe(new Date(NOW.getTime() - 2 * DAY_MS).toISOString());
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

    const preview = await getCleanSlatePreview(mockDb as unknown as PrismaClient, NOW, TIMEZONE);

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

    const result = await applyCleanSlate(mockDb as unknown as PrismaClient, NOW, TIMEZONE, {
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

    await applyCleanSlate(mockDb as unknown as PrismaClient, NOW, TIMEZONE, {
      snooze: ["s1", "s2-edited"],
      clearDate: ["c1", "c2-edited"],
      expireActions: ["a1", "a2-edited"],
    });

    // Simulate user editing s2-edited, c2-edited, and a2-edited after apply
    store.items.find((i) => i.id === "s2-edited")!.status = "done";
    store.items.find((i) => i.id === "c2-edited")!.dueDate = userNewDue;
    store.actions.find((a) => a.id === "a2-edited")!.status = "approved";

    const firstUndo = await undoCleanSlate(mockDb as unknown as PrismaClient);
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
    const secondUndo = await undoCleanSlate(mockDb as unknown as PrismaClient);
    expect(secondUndo).toEqual({ undone: false, restoredItems: 0, restoredActions: 0 });
  });

  it("dismiss hides the offer for 3 days while preserving lastApplied", async () => {
    store.items = [
      makeTask({
        id: "soft-1",
        updatedAt: new Date(NOW.getTime() - 15 * DAY_MS),
      }),
    ];
    await dismissCleanSlate(mockDb as unknown as PrismaClient, NOW);

    const withinWindow = await getCleanSlatePreview(
      mockDb as unknown as PrismaClient,
      new Date(NOW.getTime() + 2 * DAY_MS),
      TIMEZONE,
    );
    expect(withinWindow.offer).toBe(false);

    const afterWindow = await getCleanSlatePreview(
      mockDb as unknown as PrismaClient,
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
