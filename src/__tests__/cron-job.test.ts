import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { APICallError } from "ai";
import type { NotificationPrefs } from "@/lib/notification-policy";

interface CronRouteHandlers {
  GET?: (ctx: { request: Request; params: { job: string } }) => Promise<Response>;
  POST?: (ctx: { request: Request; params: { job: string } }) => Promise<Response>;
}

const {
  mockDb,
  mockIsSlackConfigured,
  mockPostSlackMessage,
  mockRunScheduler,
  mockRunMemoryInsights,
} = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
    },
    notificationLog: {
      create: vi.fn(),
    },
    item: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    financeTransaction: {
      aggregate: vi.fn(),
      findMany: vi.fn(),
    },
    pendingAction: {
      findMany: vi.fn(),
    },
    project: {
      findMany: vi.fn(),
    },
    reminder: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  mockIsSlackConfigured: vi.fn<() => boolean>(),
  mockPostSlackMessage: vi.fn(),
  mockRunScheduler: vi.fn(),
  mockRunMemoryInsights: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/slack/client", () => ({
  isSlackConfigured: mockIsSlackConfigured,
  postSlackMessage: mockPostSlackMessage,
}));

vi.mock("@/lib/services/scheduler", () => ({
  runScheduler: mockRunScheduler,
  computeSevenDayConsistency: vi.fn(() => 0),
}));

vi.mock("@/lib/services/memory-insights", () => ({
  runMemoryInsights: mockRunMemoryInsights,
}));

import { Route as CronJobRoute } from "@/routes/api/cron/$job";

function getCronPostHandler() {
  const server = CronJobRoute.options.server as { handlers?: CronRouteHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("CronJobRoute POST handler is missing");
  return post;
}

function setStoredPrefs(opts: { timezone?: string; notifications?: Partial<NotificationPrefs> }) {
  mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
  mockDb.setting.findUnique.mockResolvedValue({
    id: "prefs-user-1",
    value: JSON.stringify({
      currency: "VND",
      timezone: opts.timezone ?? "Asia/Ho_Chi_Minh",
      notifications: opts.notifications,
    }),
  });
}

function makeCronRequest(job: string): Request {
  return new Request(`http://localhost/api/cron/${job}`, {
    method: "POST",
    headers: {
      authorization: "Bearer test-cron-secret",
    },
  });
}

describe("POST /api/cron/$job notification gate", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    process.env.CRON_SECRET = "test-cron-secret";
    mockIsSlackConfigured.mockReturnValue(true);
    mockPostSlackMessage.mockResolvedValue({ ok: true });
    mockRunScheduler.mockResolvedValue({ summary: { recurringUpdated: 0, financeUpdated: 0 } });
    mockRunMemoryInsights.mockResolvedValue({ ok: true, insights: 1, expired: 0 });
    mockDb.notificationLog.create.mockResolvedValue({ id: "log-1" });
    mockDb.item.findMany.mockResolvedValue([]);
    mockDb.item.count.mockResolvedValue(0);
    mockDb.financeTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    mockDb.financeTransaction.findMany.mockResolvedValue([]);
    mockDb.pendingAction.findMany.mockResolvedValue([]);
    mockDb.project.findMany.mockResolvedValue([]);
    mockDb.reminder.findMany.mockResolvedValue([]);
    mockDb.reminder.updateMany.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("skips midday with group_off without taking a notification lock or posting to Slack", async () => {
    vi.setSystemTime(new Date("2026-12-13T05:00:00.000Z")); // 12:00 Asia/Ho_Chi_Minh
    setStoredPrefs({ notifications: { voluntary: false } });
    const POST = getCronPostHandler();

    const res = await POST({ request: makeCronRequest("midday"), params: { job: "midday" } });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: "midday",
      skipped: true,
      reason: "group_off",
    });
    expect(mockDb.notificationLog.create).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("skips midday during quiet hours without taking a lock so a daytime run later the same day still sends", async () => {
    setStoredPrefs({ notifications: { quietHours: { start: "22:00", end: "07:00" } } });
    const POST = getCronPostHandler();

    // 06:30 Asia/Ho_Chi_Minh -> inside quiet hours
    vi.setSystemTime(new Date("2026-12-12T23:30:00.000Z"));
    const heldRes = await POST({ request: makeCronRequest("midday"), params: { job: "midday" } });
    expect(heldRes.status).toBe(200);
    await expect(heldRes.json()).resolves.toMatchObject({
      ok: true,
      job: "midday",
      dateKey: "2026-12-13",
      skipped: true,
      reason: "quiet_hours",
    });
    expect(mockDb.notificationLog.create).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();

    // 12:00 same day in Asia/Ho_Chi_Minh -> outside quiet hours; lock is now acquired and Slack sends
    vi.setSystemTime(new Date("2026-12-13T05:00:00.000Z"));
    const sentRes = await POST({ request: makeCronRequest("midday"), params: { job: "midday" } });
    expect(sentRes.status).toBe(200);
    await expect(sentRes.json()).resolves.toMatchObject({
      ok: true,
      job: "midday",
      dateKey: "2026-12-13",
      sent: true,
    });
    expect(mockDb.notificationLog.create).toHaveBeenCalledWith({
      data: { jobKey: "midday", dateKey: "2026-12-13", channel: "slack" },
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);
  });

  it("sends consequence reminders even during quiet mode and quiet hours", async () => {
    vi.setSystemTime(new Date("2026-12-13T16:30:00.000Z")); // 23:30 Asia/Ho_Chi_Minh
    setStoredPrefs({
      notifications: {
        quietMode: true,
        quietHours: { start: "22:00", end: "07:00" },
      },
    });
    mockDb.reminder.findMany.mockResolvedValue([
      { id: "rem-1", item: { title: "Nộp thuế quý IV" } },
    ]);
    const POST = getCronPostHandler();

    const res = await POST({
      request: makeCronRequest("reminders"),
      params: { job: "reminders" },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: "reminders",
      dueCount: 1,
      sentCount: 1,
    });
    expect(mockDb.notificationLog.create).toHaveBeenCalledTimes(1);
    expect(mockPostSlackMessage).toHaveBeenCalledWith({
      text: "⏰ Nhắc nhẹ: *Nộp thuế quý IV*",
    });
    expect(mockDb.reminder.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["rem-1"] }, sent: false },
      data: { sent: true, sentAt: expect.any(Date) },
    });
  });

  it("runs scheduler once under its own lock when morning briefing is held by quiet_mode without taking the morning lock or posting to Slack", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    setStoredPrefs({ notifications: { quietMode: true } });
    const POST = getCronPostHandler();

    const res = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: "morning",
      skipped: true,
      reason: "quiet_mode",
      scheduler: { recurringUpdated: 0, financeUpdated: 0 },
    });
    expect(mockRunScheduler).toHaveBeenCalledTimes(1);
    expect(mockDb.notificationLog.create).toHaveBeenCalledTimes(2);
    expect(mockDb.notificationLog.create).toHaveBeenCalledWith({
      data: { jobKey: "scheduler", dateKey: "2026-12-13", channel: "system" },
    });
    expect(mockDb.notificationLog.create).toHaveBeenCalledWith({
      data: { jobKey: "memory", dateKey: "2026-12-13", channel: "system" },
    });
    await vi.waitFor(() => expect(mockRunMemoryInsights).toHaveBeenCalledTimes(1));
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("runs scheduler once when morning is held by group_off and sends Slack later the same day without re-running scheduler", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    setStoredPrefs({ notifications: { info: false } });
    const POST = getCronPostHandler();

    const heldRes = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    expect(heldRes.status).toBe(200);
    await expect(heldRes.json()).resolves.toMatchObject({
      ok: true,
      job: "morning",
      skipped: true,
      reason: "group_off",
      scheduler: { recurringUpdated: 0, financeUpdated: 0 },
    });
    expect(mockRunScheduler).toHaveBeenCalledTimes(1);
    expect(mockPostSlackMessage).not.toHaveBeenCalled();

    setStoredPrefs({ notifications: { info: true } });
    mockDb.notificationLog.create.mockImplementation(
      async ({ data }: { data: { jobKey: string } }) => {
        if (data.jobKey === "scheduler") {
          const dup = new Error("Duplicate") as Error & { code?: string };
          dup.code = "P2002";
          throw dup;
        }
        return { id: "log-2" };
      },
    );

    const retryRes = await POST({
      request: makeCronRequest("morning"),
      params: { job: "morning" },
    });
    expect(retryRes.status).toBe(200);
    await expect(retryRes.json()).resolves.toMatchObject({
      ok: true,
      job: "morning",
      sent: true,
    });
    expect(mockRunScheduler).toHaveBeenCalledTimes(1);
    expect(mockDb.notificationLog.create).toHaveBeenLastCalledWith({
      data: { jobKey: "morning", dateKey: "2026-12-13", channel: "slack" },
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);
  });

  it("runs scheduler on the morning job even when Slack is unconfigured", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    mockIsSlackConfigured.mockReturnValue(false);
    setStoredPrefs({});
    const POST = getCronPostHandler();

    const res = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: "morning",
      skipped: true,
      reason: "Slack is not configured",
      scheduler: { recurringUpdated: 0, financeUpdated: 0 },
    });
    expect(mockRunScheduler).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(mockRunMemoryInsights).toHaveBeenCalledTimes(1));
    expect(mockDb.notificationLog.create).toHaveBeenCalledWith({
      data: { jobKey: "scheduler", dateKey: "2026-12-13", channel: "system" },
    });
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("never gates the scheduler job even when quietMode is true and Slack is unconfigured", async () => {
    vi.setSystemTime(new Date("2026-12-13T16:30:00.000Z")); // 23:30 Asia/Ho_Chi_Minh
    mockIsSlackConfigured.mockReturnValue(false);
    setStoredPrefs({ notifications: { quietMode: true } });
    const POST = getCronPostHandler();

    const res = await POST({
      request: makeCronRequest("scheduler"),
      params: { job: "scheduler" },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      job: "scheduler",
    });
    expect(mockDb.notificationLog.create).toHaveBeenCalledWith({
      data: { jobKey: "scheduler", dateKey: "2026-12-13", channel: "system" },
    });
    expect(mockRunScheduler).toHaveBeenCalledTimes(1);
  });

  it("runs the memory insight pass once per day across repeated morning calls", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    setStoredPrefs({});
    const taken = new Set<string>();
    mockDb.notificationLog.create.mockImplementation(
      async ({ data }: { data: { jobKey: string; dateKey: string } }) => {
        const id = `${data.jobKey}:${data.dateKey}`;
        if (taken.has(id)) throw Object.assign(new Error("Duplicate"), { code: "P2002" });
        taken.add(id);
        return { id };
      },
    );
    const POST = getCronPostHandler();

    await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    const again = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });

    await vi.waitFor(() => expect(taken.has("memory:2026-12-13")).toBe(true));
    expect(mockRunMemoryInsights).toHaveBeenCalledTimes(1);
    expect(mockRunMemoryInsights).toHaveBeenCalledWith(new Date("2026-12-13T01:00:00.000Z"));
    const body = await again.json();
    expect(body).toMatchObject({ skipped: true, reason: "already_executed" });
    expect(body).not.toHaveProperty("memoryInsights");
  });

  it("sends the morning briefing while the memory lock and insight pass never settle", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    setStoredPrefs({});
    const never = new Promise<never>(() => {});
    mockDb.notificationLog.create.mockImplementation(
      async ({ data }: { data: { jobKey: string } }) =>
        data.jobKey === "memory" ? never : { id: data.jobKey },
    );
    mockRunMemoryInsights.mockReturnValue(never);
    const POST = getCronPostHandler();

    const res = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    await expect(res.json()).resolves.toMatchObject({ ok: true, job: "morning", sent: true });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);
  });

  it("logs a fixed code and the provider status, never the model request, when the pass fails", async () => {
    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z")); // 08:00 Asia/Ho_Chi_Minh
    setStoredPrefs({});
    mockRunMemoryInsights.mockRejectedValue(
      new APICallError({
        message: "invalid x-api-key",
        url: "https://api.anthropic.com/v1/messages",
        requestBodyValues: { prompt: "PRIVATE owner message" },
        statusCode: 401,
        responseBody: "PRIVATE response",
        isRetryable: false,
      }),
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const POST = getCronPostHandler();

    const res = await POST({ request: makeCronRequest("morning"), params: { job: "morning" } });
    await expect(res.json()).resolves.toMatchObject({ ok: true, job: "morning", sent: true });
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalled());
    expect(errorSpy.mock.calls).toEqual([
      ["[cron] memory insights failed", { code: "memory_insights_failed", status: 401 }],
    ]);
    errorSpy.mockRestore();
  });

  it("does not run the memory insight pass for other jobs", async () => {
    vi.setSystemTime(new Date("2026-12-13T05:00:00.000Z")); // 12:00 Asia/Ho_Chi_Minh
    setStoredPrefs({});
    const POST = getCronPostHandler();

    await POST({ request: makeCronRequest("midday"), params: { job: "midday" } });
    expect(mockRunMemoryInsights).not.toHaveBeenCalled();
  });
});
