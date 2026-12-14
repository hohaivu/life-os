import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { formatDateKeyInTimezone, getMsUntilNextDayInTimezone } from "@/lib/ai/timezone";
import { applyHydratedPreferences, subscribeTodayKey, toggleHabitLog } from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";
import type { PreferencesDTO } from "@/types/life-os";

interface StoredHabitLog {
  id: string;
  itemId: string;
  date: Date;
  value: number;
  note: string | null;
  level: string;
  createdAt: Date;
}

interface HabitLogRouteHandlers {
  POST?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
}

interface PreferencesRouteHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
}

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
    },
    habitLog: {
      findMany: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as HabitLogsRoute } from "@/routes/api/items/$id/habit-logs";
import { Route as PreferencesRoute } from "@/routes/api/preferences";

function getHabitLogsPost() {
  const server = HabitLogsRoute.options.server as { handlers?: HabitLogRouteHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("HabitLogsRoute POST handler missing");
  return post;
}

function getPreferencesGet() {
  const server = PreferencesRoute.options.server as
    | { handlers?: PreferencesRouteHandlers }
    | undefined;
  const get = server?.handlers?.GET;
  if (!get) throw new Error("PreferencesRoute GET handler missing");
  return get;
}

describe("Client habit today actions, preference hydration, and local-day rollover", () => {
  const originalFetch = globalThis.fetch;
  const initialTimezone = useLifeOS.getState().timezone;
  const initialCurrency = useLifeOS.getState().currency;

  let habitLogs: StoredHabitLog[];
  let settings: Map<string, string>;
  let logSeq: number;
  let capturedBodies: Array<{ url: string; body: string | undefined }>;

  beforeEach(() => {
    vi.clearAllMocks();
    habitLogs = [];
    settings = new Map<string, string>();
    logSeq = 0;
    capturedBodies = [];

    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
    mockDb.setting.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      const value = settings.get(where.id);
      return value !== undefined ? { id: where.id, value } : null;
    });
    mockDb.habitLog.findMany.mockImplementation(
      async ({ where }: { where: { itemId: string; date: { gte: Date; lt: Date } } }) =>
        habitLogs.filter(
          (l) => l.itemId === where.itemId && l.date >= where.date.gte && l.date < where.date.lt,
        ),
    );
    mockDb.habitLog.create.mockImplementation(
      async ({
        data,
      }: {
        data: {
          itemId: string;
          date: Date;
          value?: number;
          note?: string | null;
          level?: string;
        };
      }) => {
        const created: StoredHabitLog = {
          id: `hlog-${++logSeq}`,
          itemId: data.itemId,
          date: data.date,
          value: data.value ?? 1,
          note: data.note ?? null,
          level: data.level ?? "normal",
          createdAt: new Date(),
        };
        habitLogs.push(created);
        return created;
      },
    );
    mockDb.habitLog.deleteMany.mockImplementation(
      async ({ where }: { where: { itemId: string; date?: { gte?: Date; lt?: Date } } }) => {
        let count = 0;
        for (let i = habitLogs.length - 1; i >= 0; i--) {
          const log = habitLogs[i]!;
          if (log.itemId !== where.itemId) continue;
          if (where.date?.gte && log.date < where.date.gte) continue;
          if (where.date?.lt && log.date >= where.date.lt) continue;
          habitLogs.splice(i, 1);
          count++;
        }
        return { count };
      },
    );

    const postHabitLog = getHabitLogsPost();
    const getPreferences = getPreferencesGet();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const parsedUrl = new URL(rawUrl, "http://localhost");
      const rawBody = typeof init?.body === "string" ? init.body : undefined;
      capturedBodies.push({ url: parsedUrl.pathname, body: rawBody });

      const habitMatch = parsedUrl.pathname.match(/^\/api\/items\/([^/]+)\/habit-logs$/);
      if (habitMatch && (init?.method ?? "GET").toUpperCase() === "POST") {
        return postHabitLog({
          request: new Request(parsedUrl.toString(), {
            method: "POST",
            headers: init?.headers,
            body: rawBody,
          }),
          params: { id: decodeURIComponent(habitMatch[1]!) },
        });
      }

      if (
        parsedUrl.pathname === "/api/preferences" &&
        (init?.method ?? "GET").toUpperCase() === "GET"
      ) {
        return getPreferences({
          request: new Request(parsedUrl.toString(), { method: "GET" }),
        });
      }

      throw new Error(`Unexpected fetch: ${init?.method ?? "GET"} ${parsedUrl.pathname}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    useLifeOS.setState({ timezone: initialTimezone, currency: initialCurrency });
  });

  it("logs the saved user day before preference hydration and refreshes indicators on hydration", async () => {
    vi.useFakeTimers();
    // 2026-07-01T18:00:00Z is July 1 in UTC browser, but 2026-07-02 01:00 in Asia/Ho_Chi_Minh.
    vi.setSystemTime(new Date("2026-07-01T18:00:00.000Z"));
    settings.set("prefs-user-1", JSON.stringify({ timezone: "Asia/Ho_Chi_Minh", currency: "USD" }));
    habitLogs.push({
      id: "hlog-july-1",
      itemId: "hab-1",
      date: new Date("2026-07-01T00:00:00.000Z"),
      value: 1,
      note: null,
      level: "normal",
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
    });

    // Unhydrated store holds provisional UTC browser timezone
    useLifeOS.setState({ timezone: "UTC", currency: "VND" });

    // Action before preferences finish hydrating sends no explicit date
    const toggleRes = await toggleHabitLog({ id: "hab-1" });
    expect(toggleRes.logged).toBe(true);
    expect(capturedBodies[0]).toEqual({ url: "/api/items/hab-1/habit-logs", body: "{}" });
    expect(habitLogs.map((l) => l.date.toISOString())).toEqual([
      "2026-07-01T00:00:00.000Z",
      "2026-07-02T00:00:00.000Z",
    ]);

    // Preferences finish hydrating from GET /api/preferences
    const prefsRes = await fetch("/api/preferences");
    const prefs = (await prefsRes.json()) as PreferencesDTO;
    const invalidateQueries = vi.fn();
    const mockQueryClient = { invalidateQueries } as unknown as QueryClient;

    const changed = applyHydratedPreferences(prefs, mockQueryClient);
    expect(changed).toBe(true);
    expect(useLifeOS.getState().timezone).toBe("Asia/Ho_Chi_Minh");
    expect(useLifeOS.getState().currency).toBe("USD");
    expect(formatDateKeyInTimezone(new Date(), useLifeOS.getState().timezone)).toBe("2026-07-02");
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["habitLogs"] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["items"] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["item"] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["stats"] });

    // Second call with the same timezone does not re-invalidate
    invalidateQueries.mockClear();
    expect(applyHydratedPreferences(prefs, mockQueryClient)).toBe(false);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("refreshes on local-day rollover and logs the new day when toggled after midnight", async () => {
    vi.useFakeTimers();
    // 2026-07-01T16:59:00Z is 2026-07-01 23:59:00 in Asia/Ho_Chi_Minh (1 min before midnight).
    vi.setSystemTime(new Date("2026-07-01T16:59:00.000Z"));
    settings.set("prefs-user-1", JSON.stringify({ timezone: "Asia/Ho_Chi_Minh" }));
    habitLogs.push({
      id: "hlog-july-1",
      itemId: "hab-1",
      date: new Date("2026-07-01T00:00:00.000Z"),
      value: 1,
      note: null,
      level: "normal",
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
    });

    const onDayChange = vi.fn();
    const unsubscribe = subscribeTodayKey("Asia/Ho_Chi_Minh", onDayChange);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(onDayChange).not.toHaveBeenCalled();

    // Crosses 00:00:00 in Asia/Ho_Chi_Minh (17:00:00Z)
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onDayChange).toHaveBeenCalledTimes(1);
    expect(onDayChange).toHaveBeenCalledWith("2026-07-02");

    // Action after rollover without component remount still creates July 2 row and preserves July 1
    await vi.advanceTimersByTimeAsync(60_000);
    const res = await toggleHabitLog({ id: "hab-1" });
    expect(res.logged).toBe(true);
    expect(habitLogs.map((l) => l.date.toISOString())).toEqual([
      "2026-07-01T00:00:00.000Z",
      "2026-07-02T00:00:00.000Z",
    ]);

    unsubscribe();
    onDayChange.mockClear();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(onDayChange).not.toHaveBeenCalled();
  });

  it("computes next local-day rollover across DST 23h/25h days and midnight transitions", () => {
    // 2026-03-08 in America/Los_Angeles springs forward (23-hour day)
    expect(
      getMsUntilNextDayInTimezone(new Date("2026-03-08T08:00:00.000Z"), "America/Los_Angeles"),
    ).toBe(23 * 60 * 60 * 1000);

    // 2026-11-01 in America/Los_Angeles falls back (25-hour day)
    expect(
      getMsUntilNextDayInTimezone(new Date("2026-11-01T07:00:00.000Z"), "America/Los_Angeles"),
    ).toBe(25 * 60 * 60 * 1000);

    // 2026-03-07 -> 2026-03-08 in America/Havana skips 00:00 at spring-forward (23-hour day)
    const havanaNow = new Date("2026-03-07T06:00:00.000Z");
    const havanaDelay = getMsUntilNextDayInTimezone(havanaNow, "America/Havana");
    expect(havanaDelay).toBe(23 * 60 * 60 * 1000);
    expect(
      formatDateKeyInTimezone(new Date(havanaNow.getTime() + havanaDelay - 1), "America/Havana"),
    ).toBe("2026-03-07");
    expect(
      formatDateKeyInTimezone(new Date(havanaNow.getTime() + havanaDelay), "America/Havana"),
    ).toBe("2026-03-08");
  });
});
