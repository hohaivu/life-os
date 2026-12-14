import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SlackBlock } from "@/lib/slack/blocks";

interface CronRouteHandlers {
  GET?: (ctx: { request: Request; params: { job: string } }) => Promise<Response>;
}

interface MockHabitRow {
  id: string;
  title: string;
  habitLogs: Array<{ id: string; itemId: string; date: Date }>;
}

const { mockDb, mockIsSlackConfigured, mockPostSlackMessage, mockRunScheduler } = vi.hoisted(
  () => ({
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
      },
      pendingAction: {
        findMany: vi.fn(),
      },
      reminder: {
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
    },
    mockIsSlackConfigured: vi.fn(),
    mockPostSlackMessage: vi.fn(),
    mockRunScheduler: vi.fn(),
  }),
);

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/slack/client", () => ({
  isSlackConfigured: mockIsSlackConfigured,
  postSlackMessage: mockPostSlackMessage,
}));

vi.mock("@/lib/services/scheduler", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/scheduler")>(
    "@/lib/services/scheduler",
  );
  return {
    ...actual,
    runScheduler: mockRunScheduler,
  };
});

vi.mock("@/lib/services/memory-insights", () => ({
  runMemoryInsights: vi.fn(async () => ({ skipped: "no_new_data", expired: 0 })),
}));

import { Route as CronRoute } from "@/routes/api/cron/$job";

function getCronGetHandler() {
  const server = CronRoute.options.server as { handlers?: CronRouteHandlers } | undefined;
  const get = server?.handlers?.GET;
  if (!get) throw new Error("CronRoute GET handler is missing");
  return get;
}

function cronRequest(job: string): Request {
  return new Request(`http://localhost/api/cron/${job}`, {
    method: "GET",
    headers: {
      Authorization: "Bearer test-cron-secret",
    },
  });
}

function serializedBlocksText(blocks: SlackBlock[] | undefined): string {
  return JSON.stringify(blocks ?? []);
}

describe("Cron route habit day checks", () => {
  const originalCronSecret = process.env.CRON_SECRET;
  let habits: MockHabitRow[];

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret";
    habits = [];

    mockIsSlackConfigured.mockReturnValue(true);
    mockPostSlackMessage.mockResolvedValue({ ok: true, ts: "1700000000.000100" });
    mockRunScheduler.mockResolvedValue({ summary: [] });

    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
    mockDb.setting.findUnique.mockResolvedValue({
      id: "prefs-user-1",
      value: JSON.stringify({ currency: "VND", timezone: "America/Los_Angeles" }),
    });
    mockDb.notificationLog.create.mockResolvedValue({ id: "nlog-1" });
    mockDb.item.count.mockResolvedValue(0);
    mockDb.financeTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    mockDb.pendingAction.findMany.mockResolvedValue([]);
    mockDb.reminder.findMany.mockResolvedValue([]);
    mockDb.reminder.updateMany.mockResolvedValue({ count: 0 });
    mockDb.item.findMany.mockImplementation(
      async (args: {
        where?: { type?: string };
        include?: { habitLogs?: { where?: { date?: { gte?: Date } } } };
      }) => {
        if (args.where?.type !== "habit") return [];
        const gte = args.include?.habitLogs?.where?.date?.gte;
        return habits.map((h) => ({
          ...h,
          habitLogs: gte ? h.habitLogs.filter((l) => l.date >= gte) : h.habitLogs,
        }));
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("marks a canonical UTC-midnight habit log as done in morning briefing for a user west of UTC", async () => {
    vi.useFakeTimers();
    // 2026-07-01T16:00:00Z is 2026-07-01 09:00 PDT in America/Los_Angeles (UTC-7).
    vi.setSystemTime(new Date("2026-07-01T16:00:00.000Z"));

    habits = [
      {
        id: "hab-done",
        title: "Meditate",
        habitLogs: [{ id: "hl-1", itemId: "hab-done", date: new Date("2026-07-01T00:00:00.000Z") }],
      },
      {
        id: "hab-todo",
        title: "Read",
        habitLogs: [{ id: "hl-2", itemId: "hab-todo", date: new Date("2026-06-30T00:00:00.000Z") }],
      },
    ];

    const get = getCronGetHandler();
    const res = await get({ request: cronRequest("morning"), params: { job: "morning" } });
    expect(res.status).toBe(200);
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);

    const payload = mockPostSlackMessage.mock.calls[0]?.[0] as { blocks?: SlackBlock[] };
    const text = serializedBlocksText(payload.blocks);
    expect(text).toContain("✅ Meditate");
    expect(text).toContain("▫️ Read");
    expect(text).not.toContain("▫️ Meditate");
  });

  it("excludes habits already logged at UTC midnight from evening habitsLeft west of UTC", async () => {
    vi.useFakeTimers();
    // 2026-07-02T03:00:00Z is 2026-07-01 20:00 PDT in America/Los_Angeles (todayKey = 2026-07-01).
    vi.setSystemTime(new Date("2026-07-02T03:00:00.000Z"));

    habits = [
      {
        id: "hab-done",
        title: "Meditate",
        habitLogs: [{ id: "hl-1", itemId: "hab-done", date: new Date("2026-07-01T00:00:00.000Z") }],
      },
      {
        id: "hab-todo",
        title: "Read",
        habitLogs: [{ id: "hl-2", itemId: "hab-todo", date: new Date("2026-06-30T00:00:00.000Z") }],
      },
    ];

    const get = getCronGetHandler();
    const res = await get({ request: cronRequest("evening"), params: { job: "evening" } });
    expect(res.status).toBe(200);
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);

    const payload = mockPostSlackMessage.mock.calls[0]?.[0] as { blocks?: SlackBlock[] };
    const text = serializedBlocksText(payload.blocks);
    expect(text).toContain("Thói quen còn nhẹ nhàng");
    expect(text).toContain("Read");
    expect(text).not.toContain("Meditate");

    // When all habits are complete for 2026-07-01, no habitsLeft section is rendered
    mockPostSlackMessage.mockClear();
    habits = [
      {
        id: "hab-done",
        title: "Meditate",
        habitLogs: [{ id: "hl-1", itemId: "hab-done", date: new Date("2026-07-01T00:00:00.000Z") }],
      },
    ];
    const allDoneRes = await get({ request: cronRequest("evening"), params: { job: "evening" } });
    expect(allDoneRes.status).toBe(200);
    const allDonePayload = mockPostSlackMessage.mock.calls[0]?.[0] as { blocks?: SlackBlock[] };
    expect(serializedBlocksText(allDonePayload.blocks)).not.toContain("Thói quen còn nhẹ nhàng");
  });
});
