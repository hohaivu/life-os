import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface StoredItem {
  id: string;
  type: string;
  title: string;
  status: string;
  priority: number;
  dueDate: Date | null;
  scheduledAt: Date | null;
  timeBlockStart: Date | null;
  recurrenceRule: string | null;
  metadata: string | null;
  durationMinutes: number | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredReminder {
  id: string;
  itemId: string;
  remindAt: Date;
  type: string;
  channel: string;
  sent: boolean;
  sentAt: Date | null;
  createdAt: Date;
}

interface StoredNotificationLog {
  id: string;
  jobKey: string;
  dateKey: string;
  channel: string;
}

interface CronRouteHandlers {
  GET?: (ctx: { request: Request; params: { job: string } }) => Promise<Response>;
  POST?: (ctx: { request: Request; params: { job: string } }) => Promise<Response>;
}

const { mockDb, mockRequireAuth, mockIsSlackConfigured, mockPostSlackMessage } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
    },
    item: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    reminder: {
      create: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
      updateMany: vi.fn(),
    },
    financeTransaction: {
      aggregate: vi.fn(),
    },
    financeBudget: {
      findMany: vi.fn(async () => []),
    },
    pendingAction: {
      findMany: vi.fn(),
    },
    notificationLog: {
      create: vi.fn(),
    },
  },
  mockRequireAuth: vi.fn(),
  mockIsSlackConfigured: vi.fn(),
  mockPostSlackMessage: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

vi.mock("@/lib/slack/client", () => ({
  isSlackConfigured: mockIsSlackConfigured,
  postSlackMessage: mockPostSlackMessage,
}));

import { buildReminderTools } from "@/lib/ai/reminder-tools";
import {
  formatDateKeyInTimezone,
  formatTimeInTimezone,
  zonedWallTimeToUtc,
} from "@/lib/ai/timezone";
import { buildManagerTools } from "@/lib/ai/tools";
import { markRemindersSent, parseRemindAt } from "@/lib/services/reminders";
import { buildMorningBriefingBlocks } from "@/lib/slack/blocks";
import { Route as CronRoute } from "@/routes/api/cron/$job";
import { POST as McpPost } from "@/routes/api/mcp";

function getCronGetHandler() {
  const server = CronRoute.options.server as { handlers?: CronRouteHandlers } | undefined;
  const get = server?.handlers?.GET;
  if (!get) throw new Error("CronRoute GET handler is missing");
  return get;
}

function makePrismaError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function installStatefulReminderDb() {
  const items = new Map<string, StoredItem>();
  const reminders = new Map<string, StoredReminder>();
  const notificationLogs: StoredNotificationLog[] = [];
  let remSeq = 0;
  let logSeq = 0;

  function seedItem(overrides: Partial<StoredItem> & { id: string; title: string }): StoredItem {
    const now = new Date("2026-12-13T00:00:00.000Z");
    const item: StoredItem = {
      type: "task",
      status: "active",
      priority: 1,
      dueDate: null,
      scheduledAt: null,
      timeBlockStart: null,
      recurrenceRule: null,
      metadata: null,
      durationMinutes: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    items.set(item.id, item);
    return item;
  }

  function seedReminder(
    overrides: Partial<StoredReminder> & { itemId: string; remindAt: Date },
  ): StoredReminder {
    const now = new Date("2026-12-13T00:00:00.000Z");
    const row: StoredReminder = {
      id: overrides.id ?? `rem-${++remSeq}`,
      type: "notification",
      channel: "slack",
      sent: false,
      sentAt: null,
      createdAt: now,
      ...overrides,
    };
    reminders.set(row.id, row);
    return row;
  }

  mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
  mockDb.setting.findUnique.mockResolvedValue({
    id: "prefs-user-1",
    value: JSON.stringify({ currency: "VND", timezone: "Asia/Ho_Chi_Minh" }),
  });

  mockDb.item.findUnique.mockImplementation(
    async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
      const found = items.get(where.id);
      if (!found) return null;

      if (select) {
        const out: Record<string, unknown> = {};
        for (const [key, enabled] of Object.entries(select)) {
          if (enabled && key in found) {
            out[key] = found[key as keyof StoredItem];
          }
        }
        return out;
      }

      return { ...found };
    },
  );

  mockDb.item.findMany.mockImplementation(
    async ({
      where,
      take,
    }: {
      where?: {
        type?: string;
        status?: string;
        dueDate?: { lt?: Date };
        recurrenceRule?: { not?: null };
        OR?: Array<Record<string, { gte?: Date; lte?: Date }>>;
      };
      take?: number;
    } = {}) => {
      const rows = Array.from(items.values()).filter((item) => {
        if (where?.type && item.type !== where.type) return false;
        if (where?.status && item.status !== where.status) return false;
        if (where?.dueDate?.lt) {
          if (!item.dueDate || item.dueDate >= where.dueDate.lt) return false;
        }
        if (where?.recurrenceRule?.not === null && item.recurrenceRule === null) {
          return false;
        }
        if (where?.OR) {
          const matchesAny = where.OR.some((branch) => {
            for (const [field, range] of Object.entries(branch)) {
              const val = item[field as keyof StoredItem];
              if (!(val instanceof Date)) continue;
              if (range.gte && val < range.gte) continue;
              if (range.lte && val > range.lte) continue;
              return true;
            }
            return false;
          });
          if (!matchesAny) return false;
        }
        return true;
      });
      const sliced = take !== undefined ? rows.slice(0, take) : rows;
      return sliced.map((r) => ({ ...r, habitLogs: [] }));
    },
  );

  mockDb.item.update.mockImplementation(
    async ({ where, data }: { where: { id: string }; data: Partial<StoredItem> }) => {
      const existing = items.get(where.id);
      if (!existing) throw makePrismaError("P2025", "Item not found");
      const updated = { ...existing, ...data };
      items.set(where.id, updated);
      return updated;
    },
  );

  mockDb.reminder.create.mockImplementation(
    async ({ data }: { data: { itemId: string; remindAt: Date } }) => {
      if (!items.has(data.itemId)) {
        throw makePrismaError("P2003", "Foreign key constraint failed");
      }
      const created: StoredReminder = {
        id: `rem-${++remSeq}`,
        itemId: data.itemId,
        remindAt: new Date(data.remindAt.getTime()),
        type: "notification",
        channel: "slack",
        sent: false,
        sentAt: null,
        createdAt: new Date(),
      };
      reminders.set(created.id, created);
      return { ...created, remindAt: new Date(created.remindAt.getTime()) };
    },
  );

  mockDb.reminder.findMany.mockImplementation(
    async ({
      where,
      orderBy,
      take,
      include,
    }: {
      where?: {
        itemId?: string;
        sent?: boolean;
        remindAt?: { lte?: Date; lt?: Date };
      };
      orderBy?: { remindAt?: "asc" | "desc" };
      take?: number;
      include?: {
        item?: boolean | { select?: Record<string, boolean> };
      };
    } = {}) => {
      const filtered = Array.from(reminders.values()).filter((rem) => {
        if (where?.itemId !== undefined && rem.itemId !== where.itemId) return false;
        if (where?.sent !== undefined && rem.sent !== where.sent) return false;
        if (where?.remindAt?.lte && rem.remindAt > where.remindAt.lte) return false;
        if (where?.remindAt?.lt && rem.remindAt >= where.remindAt.lt) return false;
        return true;
      });

      filtered.sort((a, b) =>
        orderBy?.remindAt === "desc"
          ? b.remindAt.getTime() - a.remindAt.getTime()
          : a.remindAt.getTime() - b.remindAt.getTime(),
      );

      const limited = take !== undefined ? filtered.slice(0, take) : filtered;
      return limited.map((rem) => {
        const base: Record<string, unknown> = {
          ...rem,
          remindAt: new Date(rem.remindAt.getTime()),
          sentAt: rem.sentAt ? new Date(rem.sentAt.getTime()) : null,
          createdAt: new Date(rem.createdAt.getTime()),
        };
        if (include?.item) {
          const parent = items.get(rem.itemId);
          if (parent) {
            if (typeof include.item === "object" && include.item.select) {
              const selected: Record<string, unknown> = {};
              for (const [k, enabled] of Object.entries(include.item.select)) {
                if (enabled && k in parent) {
                  selected[k] = parent[k as keyof StoredItem];
                }
              }
              base.item = selected;
            } else {
              base.item = { ...parent };
            }
          }
        }
        return base;
      });
    },
  );

  mockDb.reminder.delete.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const existing = reminders.get(where.id);
    if (!existing) {
      throw makePrismaError("P2025", "Record to delete does not exist.");
    }
    reminders.delete(where.id);
    return existing;
  });

  mockDb.reminder.updateMany.mockImplementation(
    async ({
      where,
      data,
    }: {
      where?: { id?: { in?: string[] }; sent?: boolean };
      data: Partial<StoredReminder>;
    }) => {
      let count = 0;
      for (const [id, rem] of reminders.entries()) {
        if (where?.id?.in && !where.id.in.includes(rem.id)) continue;
        if (where?.sent !== undefined && rem.sent !== where.sent) continue;
        reminders.set(id, {
          ...rem,
          ...(data.sent !== undefined ? { sent: data.sent } : {}),
          ...(data.sentAt !== undefined
            ? { sentAt: data.sentAt ? new Date(data.sentAt.getTime()) : null }
            : {}),
        });
        count++;
      }
      return { count };
    },
  );

  mockDb.financeTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  mockDb.pendingAction.findMany.mockResolvedValue([]);

  mockDb.notificationLog.create.mockImplementation(
    async ({ data }: { data: { jobKey: string; dateKey: string; channel: string } }) => {
      const duplicate = notificationLogs.some(
        (l) => l.jobKey === data.jobKey && l.dateKey === data.dateKey,
      );
      if (duplicate) {
        throw makePrismaError("P2002", "Unique constraint failed on NotificationLog");
      }
      const row: StoredNotificationLog = {
        id: `log-${++logSeq}`,
        jobKey: data.jobKey,
        dateKey: data.dateKey,
        channel: data.channel,
      };
      notificationLogs.push(row);
      return row;
    },
  );

  return { items, reminders, notificationLogs, seedItem, seedReminder };
}

describe("timezone & parseRemindAt parsing", () => {
  it("converts wall times without offset in user timezone and round-trips cleanly", () => {
    const tz = "Asia/Ho_Chi_Minh";
    const wall = "2026-12-14T15:00";

    const utcFromHelper = zonedWallTimeToUtc(wall, tz);
    expect(utcFromHelper.toISOString()).toBe("2026-12-14T08:00:00.000Z");

    const parsed = parseRemindAt(wall, tz);
    expect(parsed.toISOString()).toBe("2026-12-14T08:00:00.000Z");

    const roundTripped = `${formatDateKeyInTimezone(parsed, tz)}T${formatTimeInTimezone(parsed, tz)}`;
    expect(roundTripped).toBe(wall);

    const midnightWall = parseRemindAt("2026-12-14T00:00", tz);
    expect(midnightWall.toISOString()).toBe("2026-12-13T17:00:00.000Z");
    expect(
      `${formatDateKeyInTimezone(midnightWall, tz)}T${formatTimeInTimezone(midnightWall, tz)}`,
    ).toBe("2026-12-14T00:00");

    expect(parseRemindAt("2026-12-14T15:00:30", tz).toISOString()).toBe("2026-12-14T08:00:30.000Z");
  });

  it("preserves explicit Z and ±HH:MM offsets identically to new Date(input)", () => {
    const samples = [
      "2026-12-14T08:00:00.000Z",
      "2026-12-14T15:00:00+07:00",
      "2026-12-14T03:00:00-05:00",
      "2026-12-14T15:00+07:00",
    ];
    for (const input of samples) {
      const parsed = parseRemindAt(input, "Asia/Ho_Chi_Minh");
      expect(parsed.getTime()).toBe(new Date(input).getTime());
    }
  });

  it("interprets date-only YYYY-MM-DD as local midnight for positive and negative timezones", () => {
    expect(parseRemindAt("2026-12-14", "Asia/Ho_Chi_Minh").toISOString()).toBe(
      "2026-12-13T17:00:00.000Z",
    );
    expect(parseRemindAt("2026-12-14", "America/New_York").toISOString()).toBe(
      "2026-12-14T05:00:00.000Z",
    );
  });

  it("resolves date-only YYYY-MM-DD to exact local midnight on DST transition days", () => {
    expect(parseRemindAt("2026-10-04", "Australia/Sydney").toISOString()).toBe(
      "2026-10-03T14:00:00.000Z",
    );
    expect(parseRemindAt("2026-04-05", "Australia/Sydney").toISOString()).toBe(
      "2026-04-04T13:00:00.000Z",
    );
  });

  it("preserves four-digit years below 100 when converting wall times and formatting date keys", () => {
    const tz = "Asia/Ho_Chi_Minh";
    const wall = "0099-06-01T12:00";

    const utcFromHelper = zonedWallTimeToUtc(wall, tz);
    expect(utcFromHelper.toISOString()).toBe("0099-06-01T04:53:30.000Z");

    const parsed = parseRemindAt(wall, tz);
    expect(parsed.toISOString()).toBe("0099-06-01T04:53:30.000Z");

    const roundTripped = `${formatDateKeyInTimezone(parsed, tz)}T${formatTimeInTimezone(parsed, tz)}`;
    expect(roundTripped).toBe(wall);
  });

  it("rejects impossible calendar dates and non-date strings without returning Invalid Date", () => {
    const invalidInputs = [
      "2026-02-30T10:00",
      "2026-02-30",
      "2026-02-30T10:00:00Z",
      "2026-12-14T25:00",
      "abc",
      "",
      "   ",
      "2026-12-14 15:00",
    ];
    for (const input of invalidInputs) {
      expect(() => parseRemindAt(input, "Asia/Ho_Chi_Minh")).toThrow(
        `Invalid remindAt: "${input}"`,
      );
    }

    expect(() => zonedWallTimeToUtc("2026-02-30T10:00", "Asia/Ho_Chi_Minh")).toThrow(
      /Invalid local wall time/,
    );
    expect(() => zonedWallTimeToUtc("abc", "Asia/Ho_Chi_Minh")).toThrow(/Invalid local wall time/);
  });
});

describe("manageReminder tool, MCP integration & reminder service idempotency", () => {
  let store: ReturnType<typeof installStatefulReminderDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    store = installStatefulReminderDb();
    mockRequireAuth.mockResolvedValue({
      userId: "api-token",
      tokenId: "tok-1",
      twoFactorVerified: true,
      via: "api-token",
      scope: "full",
    });
  });

  it("exposes manageReminder in buildManagerTools and supports create, list, delete via execute", async () => {
    store.seedItem({ id: "task-1", title: "Call Mom" });
    store.seedItem({ id: "task-2", title: "Pay rent" });

    const managerTools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(managerTools.manageReminder).toBeDefined();

    const { manageReminder } = buildReminderTools({ timezone: "Asia/Ho_Chi_Minh" });
    const exec = manageReminder.execute;
    if (!exec) throw new Error("manageReminder.execute is missing");

    const ctx = { toolCallId: "tc-1", messages: [], context: {} };

    const created = (await exec(
      { action: "create", itemId: "task-1", remindAt: "2026-12-14T15:00" },
      ctx,
    )) as {
      action: string;
      timezone: string;
      reminder: { id: string; itemId: string; remindAt: string; remindAtLocal: string };
    };
    expect(created.action).toBe("create");
    expect(created.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(created.reminder).toMatchObject({
      itemId: "task-1",
      remindAt: "2026-12-14T08:00:00.000Z",
      remindAtLocal: "2026-12-14T15:00",
    });

    await exec({ action: "create", itemId: "task-2", remindAt: "2026-12-14T09:00" }, ctx);
    store.seedReminder({
      id: "rem-sent-old",
      itemId: "task-1",
      remindAt: new Date("2026-12-12T02:00:00.000Z"),
      sent: true,
      sentAt: new Date("2026-12-12T00:30:00.000Z"),
    });

    const listedAllUnsent = (await exec({ action: "list" }, ctx)) as {
      action: string;
      count: number;
      reminders: Array<{
        id: string;
        itemId: string;
        remindAtLocal: string;
        item?: { title: string };
      }>;
    };
    expect(listedAllUnsent.count).toBe(2);
    expect(listedAllUnsent.reminders.map((r) => r.itemId)).toEqual(["task-2", "task-1"]);
    expect(listedAllUnsent.reminders[0].remindAtLocal).toBe("2026-12-14T09:00");
    expect(listedAllUnsent.reminders[0].item?.title).toBe("Pay rent");

    const listedWithSent = (await exec(
      { action: "list", itemId: "task-1", includeSent: true },
      ctx,
    )) as { count: number };
    expect(listedWithSent.count).toBe(2);

    const deleted = (await exec({ action: "delete", id: created.reminder.id }, ctx)) as {
      action: string;
      deleted: boolean;
      id: string;
    };
    expect(deleted).toEqual({ action: "delete", deleted: true, id: created.reminder.id });
    expect(store.reminders.has(created.reminder.id)).toBe(false);

    await expect(exec({ action: "delete", id: "missing-rem" }, ctx)).rejects.toThrow(
      "Reminder not found",
    );
    await expect(
      exec({ action: "create", itemId: "missing-item", remindAt: "2026-12-14T15:00" }, ctx),
    ).rejects.toThrow("Item not found");
    expect(store.reminders.size).toBe(2);
  });

  it("wraps missing-item errors as MCP isError without writing rows", async () => {
    const req = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer lifeos_test_token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "manageReminder",
          arguments: {
            action: "create",
            itemId: "does-not-exist",
            remindAt: "2026-12-14T15:00",
          },
        },
      }),
    });

    const res = await McpPost(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toContain("Item not found");
    expect(store.reminders.size).toBe(0);
  });

  it("never updates sentAt on already-sent rows in markRemindersSent", async () => {
    store.seedItem({ id: "task-1", title: "Call Mom" });
    const originalSentAt = new Date("2026-12-10T00:30:00.000Z");
    store.seedReminder({
      id: "rem-already-sent",
      itemId: "task-1",
      remindAt: new Date("2026-12-10T08:00:00.000Z"),
      sent: true,
      sentAt: originalSentAt,
    });
    store.seedReminder({
      id: "rem-unsent",
      itemId: "task-1",
      remindAt: new Date("2026-12-14T08:00:00.000Z"),
      sent: false,
      sentAt: null,
    });

    const emptyRes = await markRemindersSent([]);
    expect(emptyRes).toEqual({ count: 0 });
    expect(mockDb.reminder.updateMany).not.toHaveBeenCalled();

    const marked = await markRemindersSent(["rem-already-sent", "rem-unsent"]);
    expect(marked).toEqual({ count: 1 });
    expect(store.reminders.get("rem-already-sent")?.sentAt?.toISOString()).toBe(
      originalSentAt.toISOString(),
    );
    expect(store.reminders.get("rem-unsent")?.sent).toBe(true);
    expect(store.reminders.get("rem-unsent")?.sentAt).toBeInstanceOf(Date);
  });
});

describe("buildMorningBriefingBlocks & cron delivery (/api/cron/$job)", () => {
  const originalCronSecret = process.env.CRON_SECRET;
  let store: ReturnType<typeof installStatefulReminderDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    process.env.CRON_SECRET = "test-cron-secret";
    store = installStatefulReminderDb();
    mockIsSlackConfigured.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("keeps buildMorningBriefingBlocks identical when reminders are absent/empty and inserts reminder section after tasks when present", () => {
    const baseInput = {
      dateLabel: "2026-12-14",
      tasks: [{ id: "t1", title: "Write spec", durationMinutes: 25 }],
      overdueTasks: [{ id: "t2", title: "Old task" }],
      habits: [{ id: "h1", title: "Walk", doneToday: true }],
      cashflowNote: "Đã chi 100.000 ₫",
      appBaseUrl: "https://life-os.example",
    };

    const withoutReminders = buildMorningBriefingBlocks(baseInput);
    const withEmptyReminders = buildMorningBriefingBlocks({ ...baseInput, reminders: [] });
    expect(withEmptyReminders).toEqual(withoutReminders);

    const withReminders = buildMorningBriefingBlocks({
      ...baseInput,
      reminders: [
        { title: "Call Mom", timeLabel: "15:00" },
        { title: "Dentist", timeLabel: "18:30" },
      ],
    });

    expect(withReminders.length).toBe(withoutReminders.length + 1);
    const reminderBlock = withReminders[6];
    expect(reminderBlock).toEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*⏰ Nhắc hôm nay:*\n• 15:00 — Call Mom\n• 18:30 — Dentist",
      },
    });
    // Placed after the tasks actions (3) and energy pick (4-5), before overdueTasks (7)
    expect(JSON.stringify(withReminders[7])).toContain("Việc cũ chưa xong");
  });

  it("morning cron includes due reminders in digest, marks sent only on Slack ok, and enforces daily idempotency", async () => {
    const GET = getCronGetHandler();
    // 2026-12-14 07:30 Asia/Ho_Chi_Minh = 2026-12-14 00:30 UTC
    vi.setSystemTime(new Date("2026-12-14T00:30:00.000Z"));

    store.seedItem({ id: "task-1", title: "Gọi mẹ" });
    store.seedItem({ id: "task-2", title: "Đóng tiền điện" });
    store.seedItem({ id: "task-3", title: "Họp ngày mai" });

    // Earlier unsent reminder (overdue into today's digest) + reminder due later today (15:00 ICT)
    store.seedReminder({
      id: "rem-prev-day",
      itemId: "task-2",
      remindAt: new Date("2026-12-13T11:00:00.000Z"), // 18:00 ICT Dec 13
    });
    store.seedReminder({
      id: "rem-today",
      itemId: "task-1",
      remindAt: new Date("2026-12-14T08:00:00.000Z"), // 15:00 ICT Dec 14
    });
    // Already-sent reminder & tomorrow's reminder must not be sent
    store.seedReminder({
      id: "rem-sent",
      itemId: "task-1",
      remindAt: new Date("2026-12-14T01:00:00.000Z"),
      sent: true,
      sentAt: new Date("2026-12-14T00:10:00.000Z"),
    });
    store.seedReminder({
      id: "rem-tomorrow",
      itemId: "task-3",
      remindAt: new Date("2026-12-15T01:00:00.000Z"), // 08:00 ICT Dec 15
    });

    mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: "1765672200.000100" });

    const firstRes = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const firstJson = await firstRes.json();

    expect(firstRes.status).toBe(200);
    expect(firstJson).toMatchObject({
      ok: true,
      job: "morning",
      dateKey: "2026-12-14",
      sent: true,
      remindersSent: 2,
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);
    const postedPayload = mockPostSlackMessage.mock.calls[0][0] as {
      blocks?: Array<{ type?: string; text?: { type?: string; text?: string } }>;
    };
    const reminderBlock = postedPayload.blocks?.find(
      (b) => b.type === "section" && b.text?.text?.includes("⏰ Nhắc hôm nay"),
    );
    expect(reminderBlock).toEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*⏰ Nhắc hôm nay:*\n• 2026-12-13 18:00 — Đóng tiền điện\n• 15:00 — Gọi mẹ",
      },
    });
    const serializedBlocks = JSON.stringify(postedPayload.blocks);
    expect(serializedBlocks).not.toContain("Họp ngày mai");

    expect(store.reminders.get("rem-prev-day")?.sent).toBe(true);
    expect(store.reminders.get("rem-today")?.sent).toBe(true);
    expect(store.reminders.get("rem-tomorrow")?.sent).toBe(false);

    // Second morning call on the same day is skipped by NotificationLog lock
    const duplicateRes = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const duplicateJson = await duplicateRes.json();
    expect(duplicateJson).toEqual({
      ok: true,
      job: "morning",
      dateKey: "2026-12-14",
      skipped: true,
      reason: "already_executed",
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);

    // Next morning with Slack post failing (returning null): nothing marked sent
    vi.setSystemTime(new Date("2026-12-15T00:30:00.000Z"));
    mockPostSlackMessage.mockResolvedValueOnce(null);

    const failedRes = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const failedJson = await failedRes.json();
    expect(failedJson).toMatchObject({
      ok: true,
      job: "morning",
      dateKey: "2026-12-15",
      sent: false,
      remindersSent: 0,
    });
    expect(store.reminders.get("rem-tomorrow")?.sent).toBe(false);
    expect(store.reminders.get("rem-tomorrow")?.sentAt).toBeNull();
  });

  it("does not send date-only Australia/Sydney spring-forward reminder a day early", async () => {
    const GET = getCronGetHandler();
    mockDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({ currency: "VND", timezone: "Australia/Sydney" }),
    });

    store.seedItem({ id: "task-syd", title: "Sydney DST reminder" });
    const { manageReminder } = buildReminderTools({ timezone: "Australia/Sydney" });
    const exec = manageReminder.execute;
    if (!exec) throw new Error("manageReminder.execute is missing");

    const created = (await exec(
      { action: "create", itemId: "task-syd", remindAt: "2026-10-04" },
      { toolCallId: "tc-syd", messages: [], context: {} },
    )) as { reminder: { id: string; remindAt: string } };
    expect(created.reminder.remindAt).toBe("2026-10-03T14:00:00.000Z");

    // Local Oct 3 10:30 AEST -> must NOT send Oct 4 date-only reminder
    vi.setSystemTime(new Date("2026-10-03T00:30:00.000Z"));
    mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: "1" });
    const oct3Res = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const oct3Json = await oct3Res.json();
    expect(oct3Json).toMatchObject({ dateKey: "2026-10-03", sent: true, remindersSent: 0 });
    expect(store.reminders.get(created.reminder.id)?.sent).toBe(false);

    // Local Oct 4 11:30 AEDT -> MUST send Oct 4 date-only reminder as 00:00
    vi.setSystemTime(new Date("2026-10-04T00:30:00.000Z"));
    mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: "2" });
    const oct4Res = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const oct4Json = await oct4Res.json();
    expect(oct4Json).toMatchObject({ dateKey: "2026-10-04", sent: true, remindersSent: 1 });
    expect(store.reminders.get(created.reminder.id)?.sent).toBe(true);
    const payload = mockPostSlackMessage.mock.calls[1][0] as {
      blocks?: Array<{ type?: string; text?: { text?: string } }>;
    };
    expect(JSON.stringify(payload.blocks)).toContain("• 00:00 — Sydney DST reminder");
  });

  it("uses exclusive local next-day cutoff in morning cron across 23h and 25h DST days", async () => {
    const GET = getCronGetHandler();
    const scenarios = [
      {
        label: "23-hour spring-forward day",
        nowIso: "2026-03-09T00:30:00.000Z", // 2026-03-08 20:30 EDT
        expectedDateKey: "2026-03-08",
        dueItems: [
          { id: "rem-mar8", itemId: "t-mar8", title: "Late March 8", at: "2026-03-08T23:30-04:00" },
        ],
        nextDayItems: [
          {
            id: "rem-mar9-00",
            itemId: "t-mar9-00",
            title: "Midnight March 9",
            at: "2026-03-09T00:00-04:00",
          },
          {
            id: "rem-mar9-30",
            itemId: "t-mar9-30",
            title: "Early March 9",
            at: "2026-03-09T00:30-04:00",
          },
        ],
      },
      {
        label: "25-hour fall-back day",
        nowIso: "2026-11-02T00:30:00.000Z", // 2026-11-01 19:30 EST
        expectedDateKey: "2026-11-01",
        dueItems: [
          {
            id: "rem-nov1",
            itemId: "t-nov1",
            title: "Final hour Nov 1",
            at: "2026-11-01T23:30-05:00",
          },
        ],
        nextDayItems: [
          {
            id: "rem-nov2",
            itemId: "t-nov2",
            title: "Midnight Nov 2",
            at: "2026-11-02T00:00-05:00",
          },
        ],
      },
    ];

    for (const [idx, scenario] of scenarios.entries()) {
      store = installStatefulReminderDb();
      mockDb.setting.findUnique.mockResolvedValue({
        id: "prefs-user-1",
        value: JSON.stringify({ currency: "VND", timezone: "America/New_York" }),
      });
      vi.setSystemTime(new Date(scenario.nowIso));

      for (const entry of [...scenario.dueItems, ...scenario.nextDayItems]) {
        store.seedItem({ id: entry.itemId, title: entry.title });
        store.seedReminder({
          id: entry.id,
          itemId: entry.itemId,
          remindAt: parseRemindAt(entry.at, "America/New_York"),
        });
      }

      mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: String(idx + 1) });
      const res = await GET({
        request: new Request("http://localhost:3000/api/cron/morning", {
          headers: { Authorization: "Bearer test-cron-secret" },
        }),
        params: { job: "morning" },
      });
      const json = await res.json();
      expect(json, scenario.label).toMatchObject({
        dateKey: scenario.expectedDateKey,
        sent: true,
        remindersSent: scenario.dueItems.length,
      });

      const payload = mockPostSlackMessage.mock.calls[idx][0] as {
        blocks?: Array<{ type?: string; text?: { text?: string } }>;
      };
      const serialized = JSON.stringify(payload.blocks);
      for (const due of scenario.dueItems) {
        expect(store.reminders.get(due.id)?.sent, `${scenario.label}:${due.id}`).toBe(true);
        expect(serialized).toContain(due.title);
      }
      for (const next of scenario.nextDayItems) {
        expect(store.reminders.get(next.id)?.sent, `${scenario.label}:${next.id}`).toBe(false);
        expect(serialized).not.toContain(next.title);
      }
    }
  });

  it("splits long morning reminder lists across Slack-sized sections without dropping or truncating lines", async () => {
    const GET = getCronGetHandler();
    vi.setSystemTime(new Date("2026-12-14T00:30:00.000Z")); // 07:30 ICT

    const { manageReminder } = buildReminderTools({ timezone: "Asia/Ho_Chi_Minh" });
    const exec = manageReminder.execute;
    if (!exec) throw new Error("manageReminder.execute is missing");
    const ctx = { toolCallId: "tc-long", messages: [], context: {} };

    const titles: string[] = [];
    const reminderIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const prefix = `R${i}-START-`;
      const suffix = `-END-R${i}`;
      const title = `${prefix}${"x".repeat(500 - prefix.length - suffix.length)}${suffix}`;
      titles.push(title);
      store.seedItem({ id: `long-${i}`, title });
      const created = (await exec(
        { action: "create", itemId: `long-${i}`, remindAt: `2026-12-14T1${i - 1}:00` },
        ctx,
      )) as { reminder: { id: string } };
      reminderIds.push(created.reminder.id);
    }

    mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: "1" });
    const res = await GET({
      request: new Request("http://localhost:3000/api/cron/morning", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "morning" },
    });
    const json = await res.json();
    expect(json).toMatchObject({ dateKey: "2026-12-14", sent: true, remindersSent: 7 });
    for (const id of reminderIds) {
      expect(store.reminders.get(id)?.sent).toBe(true);
    }

    const postedPayload = mockPostSlackMessage.mock.calls[0][0] as {
      blocks?: Array<{ type?: string; text?: { type?: string; text?: string } }>;
    };
    const blocks = postedPayload.blocks ?? [];
    for (const block of blocks) {
      if (block.type === "section" && block.text?.text) {
        expect(block.text.text.length).toBeLessThanOrEqual(2800);
      }
    }

    const reminderBlocks = blocks.filter(
      (b) =>
        b.type === "section" &&
        b.text?.text !== undefined &&
        (b.text.text.startsWith("*⏰ Nhắc hôm nay:*") || b.text.text.startsWith("• 1")),
    );
    expect(reminderBlocks.length).toBeGreaterThanOrEqual(2);
    const combinedReminderText = reminderBlocks.map((b) => b.text?.text ?? "").join("\n");
    for (const title of titles) {
      expect(combinedReminderText).toContain(title);
    }
  });

  it("reminders cron sends one message per due reminder and marks sent only when ok", async () => {
    const GET = getCronGetHandler();
    vi.setSystemTime(new Date("2026-12-14T08:05:00.000Z")); // 15:05 ICT

    store.seedItem({ id: "task-1", title: "First due" });
    store.seedItem({ id: "task-2", title: "Second due" });
    store.seedItem({ id: "task-3", title: "Future reminder" });

    store.seedReminder({
      id: "rem-1",
      itemId: "task-1",
      remindAt: new Date("2026-12-14T08:00:00.000Z"),
    });
    store.seedReminder({
      id: "rem-2",
      itemId: "task-2",
      remindAt: new Date("2026-12-14T08:04:00.000Z"),
    });
    store.seedReminder({
      id: "rem-3",
      itemId: "task-3",
      remindAt: new Date("2026-12-14T08:10:00.000Z"),
    });

    mockPostSlackMessage.mockResolvedValueOnce({ ok: true, ts: "1" }).mockResolvedValueOnce(null);

    const res = await GET({
      request: new Request("http://localhost:3000/api/cron/reminders", {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      params: { job: "reminders" },
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({
      ok: true,
      job: "reminders",
      dateKey: "2026-12-14T15:05",
      dueCount: 2,
      sentCount: 1,
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(2);
    expect(mockPostSlackMessage).toHaveBeenNthCalledWith(1, {
      text: "⏰ Nhắc nhẹ: *First due*",
    });
    expect(mockPostSlackMessage).toHaveBeenNthCalledWith(2, {
      text: "⏰ Nhắc nhẹ: *Second due*",
    });
    expect(store.reminders.get("rem-1")?.sent).toBe(true);
    expect(store.reminders.get("rem-2")?.sent).toBe(false);
    expect(store.reminders.get("rem-3")?.sent).toBe(false);
  });
});
