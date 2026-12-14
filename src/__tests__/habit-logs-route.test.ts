import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { formatDateKeyInTimezone } from "@/lib/ai/timezone";
import { dateKeyToStoredDate, toStoredDateKey } from "@/lib/services/life";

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
  GET?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
  POST?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
}

interface PreferencesRouteHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
  PATCH?: (ctx: { request: Request }) => Promise<Response>;
}

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    habitLog: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
      updateMany: vi.fn(),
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

import { buildManagerTools } from "@/lib/ai/tools";
import { encryptSecret } from "@/lib/crypto";
import { Route as HabitLogsRoute } from "@/routes/api/items/$id/habit-logs";
import { Route as PreferencesRoute } from "@/routes/api/preferences";

function getHabitLogsHandlers() {
  const server = HabitLogsRoute.options.server as { handlers?: HabitLogRouteHandlers } | undefined;
  const post = server?.handlers?.POST;
  const get = server?.handlers?.GET;
  if (!post || !get) throw new Error("HabitLogsRoute handlers are missing");
  return { get, post };
}

function getPreferencesHandlers() {
  const server = PreferencesRoute.options.server as
    | { handlers?: PreferencesRouteHandlers }
    | undefined;
  const get = server?.handlers?.GET;
  const patch = server?.handlers?.PATCH;
  if (!get || !patch) throw new Error("PreferencesRoute handlers are missing");
  return { get, patch };
}

function jsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Habit logs & preferences routes", () => {
  const originalTz = process.env.TZ;
  const originalUserTz = process.env.USER_TIMEZONE;
  let habitLogs: StoredHabitLog[];
  let settings: Map<string, string>;
  let logSeq: number;

  beforeEach(() => {
    vi.clearAllMocks();
    habitLogs = [];
    settings = new Map<string, string>();
    logSeq = 0;
    delete process.env.USER_TIMEZONE;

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

    mockDb.setting.upsert.mockImplementation(
      async ({
        where,
        update,
        create,
      }: {
        where: { id: string };
        update: { value: string };
        create: { id: string; value: string };
      }) => {
        const nextValue = settings.has(where.id) ? update.value : create.value;
        settings.set(where.id, nextValue);
        return { id: where.id, value: nextValue };
      },
    );

    mockDb.habitLog.findUnique.mockImplementation(
      async ({ where }: { where: { itemId_date: { itemId: string; date: Date } } }) => {
        const { itemId, date } = where.itemId_date;
        return (
          habitLogs.find((l) => l.itemId === itemId && l.date.getTime() === date.getTime()) ?? null
        );
      },
    );

    mockDb.habitLog.findFirst.mockImplementation(
      async ({ where }: { where: { itemId: string; date?: { gte?: Date; lt?: Date } } }) => {
        return (
          habitLogs.find((l) => {
            if (l.itemId !== where.itemId) return false;
            if (where.date?.gte && l.date < where.date.gte) return false;
            if (where.date?.lt && l.date >= where.date.lt) return false;
            return true;
          }) ?? null
        );
      },
    );

    mockDb.habitLog.findMany.mockImplementation(
      async ({ where }: { where: { itemId: string; date?: { gte?: Date; lt?: Date } } }) => {
        return habitLogs
          .filter((l) => {
            if (l.itemId !== where.itemId) return false;
            if (where.date?.gte && l.date < where.date.gte) return false;
            if (where.date?.lt && l.date >= where.date.lt) return false;
            return true;
          })
          .sort((a, b) => b.date.getTime() - a.date.getTime());
      },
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

    mockDb.habitLog.updateMany.mockImplementation(
      async ({
        where,
        data,
      }: {
        where: { itemId: string; date: { gte: Date; lt: Date } };
        data: { level: string };
      }) => {
        const hits = habitLogs.filter(
          (l) => l.itemId === where.itemId && l.date >= where.date.gte && l.date < where.date.lt,
        );
        for (const l of hits) l.level = data.level;
        return { count: hits.length };
      },
    );

    mockDb.habitLog.delete.mockImplementation(async ({ where }: { where: { id: string } }) => {
      const idx = habitLogs.findIndex((l) => l.id === where.id);
      if (idx === -1) throw new Error(`HabitLog ${where.id} not found`);
      const [removed] = habitLogs.splice(idx, 1);
      return removed;
    });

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
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
    if (originalUserTz === undefined) {
      delete process.env.USER_TIMEZONE;
    } else {
      process.env.USER_TIMEZONE = originalUserTz;
    }
  });

  it("round-trips dateKeyToStoredDate and toStoredDateKey regardless of process TZ", () => {
    for (const tz of ["America/Los_Angeles", "Asia/Ho_Chi_Minh", "UTC"]) {
      process.env.TZ = tz;
      for (const key of ["2026-07-01", "2024-02-29", "2026-12-31"]) {
        const stored = dateKeyToStoredDate(key);
        expect(stored.toISOString()).toBe(`${key}T00:00:00.000Z`);
        expect(toStoredDateKey(stored)).toBe(key);
      }
    }
  });

  it("POST without date stores the user timezone day at UTC midnight and matches AI toggleHabit", async () => {
    vi.useFakeTimers();
    // 2026-06-30T18:00:00Z is 2026-07-01 01:00 in Asia/Ho_Chi_Minh (VN day != UTC day).
    vi.setSystemTime(new Date("2026-06-30T18:00:00.000Z"));
    settings.set("prefs-user-1", JSON.stringify({ timezone: "Asia/Ho_Chi_Minh" }));

    const { post } = getHabitLogsHandlers();
    const webRes = await post({
      request: jsonRequest("http://localhost/api/items/hab-1/habit-logs", "POST", {}),
      params: { id: "hab-1" },
    });
    expect(webRes.status).toBe(200);
    const webBody = (await webRes.json()) as { logged: boolean; log: { date: string } };
    expect(webBody.logged).toBe(true);
    expect(webBody.log.date).toBe("2026-07-01T00:00:00.000Z");
    expect(habitLogs).toHaveLength(1);
    const webStoredDate = habitLogs[0]!.date.toISOString();

    // API-token auth also resolves primary user's preferences
    mockRequireAuth.mockResolvedValueOnce({
      userId: "api-token",
      tokenId: "tok-1",
      twoFactorVerified: true,
      via: "api-token",
    });
    const tokenRes = await post({
      request: jsonRequest("http://localhost/api/items/hab-token/habit-logs", "POST", {}),
      params: { id: "hab-token" },
    });
    expect(tokenRes.status).toBe(200);
    const tokenBody = (await tokenRes.json()) as { logged: boolean; log: { date: string } };
    expect(tokenBody.log.date).toBe("2026-07-01T00:00:00.000Z");

    // AI toggleHabit at the exact same instant and timezone stores the exact same Date value
    const tools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    const aiExecute = tools.toggleHabit.execute;
    if (!aiExecute) throw new Error("toggleHabit execute handler missing");
    await aiExecute({ itemId: "hab-ai" }, { toolCallId: "test-toggle", messages: [], context: {} });
    const aiLog = habitLogs.find((l) => l.itemId === "hab-ai");
    expect(aiLog).toBeDefined();
    expect(aiLog!.date.toISOString()).toBe(webStoredDate);
  });

  it("POST with explicit YYYY-MM-DD stores UTC midnight regardless of process TZ and toggles idempotently", async () => {
    const { post } = getHabitLogsHandlers();

    process.env.TZ = "America/Los_Angeles";
    const first = await post({
      request: jsonRequest("http://localhost/api/items/hab-2/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-2" },
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { logged: boolean; log: { date: string } };
    expect(firstBody.logged).toBe(true);
    expect(firstBody.log.date).toBe("2026-07-01T00:00:00.000Z");
    expect(habitLogs).toHaveLength(1);

    // Second POST on same date under a different process TZ deletes (0 rows)
    process.env.TZ = "Asia/Ho_Chi_Minh";
    const second = await post({
      request: jsonRequest("http://localhost/api/items/hab-2/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-2" },
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ logged: false, level: null });
    expect(habitLogs).toHaveLength(0);

    // Third POST recreates (1 row)
    const third = await post({
      request: jsonRequest("http://localhost/api/items/hab-2/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-2" },
    });
    expect(third.status).toBe(200);
    const thirdBody = (await third.json()) as { logged: boolean; log: { date: string } };
    expect(thirdBody.logged).toBe(true);
    expect(thirdBody.log.date).toBe("2026-07-01T00:00:00.000Z");
    expect(habitLogs).toHaveLength(1);
  });

  it("toggles legacy non-midnight and duplicated rows for the recognized UTC day key", async () => {
    const { get, post } = getHabitLogsHandlers();

    // Unmigrated non-midnight row (old Web route on UTC+7 server) + adjacent day rows + another habit
    habitLogs.push(
      {
        id: "hlog-prev",
        itemId: "hab-legacy",
        date: new Date("2026-06-30T23:59:59.999Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-06-30T23:59:59.999Z"),
      },
      {
        id: "hlog-legacy-1",
        itemId: "hab-legacy",
        date: new Date("2026-07-01T17:00:00.000Z"),
        value: 1,
        note: "legacy",
        level: "normal",
        createdAt: new Date("2026-07-01T17:00:00.000Z"),
      },
      {
        id: "hlog-next",
        itemId: "hab-legacy",
        date: new Date("2026-07-02T00:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-02T00:00:00.000Z"),
      },
      {
        id: "hlog-other",
        itemId: "hab-other",
        date: new Date("2026-07-01T17:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-01T17:00:00.000Z"),
      },
    );

    // Reads leave legacy timestamps untouched
    const getRes = await get({
      request: jsonRequest("http://localhost/api/items/hab-legacy/habit-logs", "GET"),
      params: { id: "hab-legacy" },
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { logs: Array<{ date: string }> };
    expect(getBody.logs.map((l) => l.date)).toContain("2026-07-01T17:00:00.000Z");

    // Web POST for 2026-07-01 unchecks the legacy row and preserves adjacent days & other habits
    const uncheckRes = await post({
      request: jsonRequest("http://localhost/api/items/hab-legacy/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-legacy" },
    });
    expect(uncheckRes.status).toBe(200);
    expect(await uncheckRes.json()).toEqual({ logged: false, level: null });
    expect(habitLogs.map((l) => l.id)).toEqual(["hlog-prev", "hlog-next", "hlog-other"]);

    // Re-checking writes the canonical UTC-midnight row
    const recheckRes = await post({
      request: jsonRequest("http://localhost/api/items/hab-legacy/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-legacy" },
    });
    expect(recheckRes.status).toBe(200);
    const recheckBody = (await recheckRes.json()) as { logged: boolean; log: { date: string } };
    expect(recheckBody.logged).toBe(true);
    expect(recheckBody.log.date).toBe("2026-07-01T00:00:00.000Z");

    // Already-duplicated key (both canonical UTC midnight and legacy non-midnight row):
    // single Web toggle removes both rows
    habitLogs.push(
      {
        id: "hlog-dup-web-1",
        itemId: "hab-dup-web",
        date: new Date("2026-07-01T00:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        id: "hlog-dup-web-2",
        itemId: "hab-dup-web",
        date: new Date("2026-07-01T17:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-01T17:00:00.000Z"),
      },
    );
    const dupWebRes = await post({
      request: jsonRequest("http://localhost/api/items/hab-dup-web/habit-logs", "POST", {
        date: "2026-07-01",
      }),
      params: { id: "hab-dup-web" },
    });
    expect(dupWebRes.status).toBe(200);
    expect(await dupWebRes.json()).toEqual({ logged: false, level: null });
    expect(habitLogs.filter((l) => l.itemId === "hab-dup-web")).toHaveLength(0);

    // Single AI toggleHabit also removes all rows for an already-duplicated key
    habitLogs.push(
      {
        id: "hlog-dup-ai-1",
        itemId: "hab-dup-ai",
        date: new Date("2026-07-01T00:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        id: "hlog-dup-ai-2",
        itemId: "hab-dup-ai",
        date: new Date("2026-07-01T17:00:00.000Z"),
        value: 1,
        note: null,
        level: "normal",
        createdAt: new Date("2026-07-01T17:00:00.000Z"),
      },
    );
    const tools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    const aiExecute = tools.toggleHabit.execute;
    if (!aiExecute) throw new Error("toggleHabit execute handler missing");
    const aiDupResult = await aiExecute(
      { itemId: "hab-dup-ai", date: "2026-07-01" },
      { toolCallId: "test-dup-ai", messages: [], context: {} },
    );
    expect(aiDupResult).toMatchObject({
      itemId: "hab-dup-ai",
      date: "2026-07-01",
      logged: false,
      value: 0,
      consistency7d: 0,
    });
    expect(habitLogs.filter((l) => l.itemId === "hab-dup-ai")).toHaveLength(0);
  });

  it("POST rejects invalid dates with 400 and creates no row", async () => {
    const { post } = getHabitLogsHandlers();

    for (const badDate of ["bad", "2026-07-01T00:00:00Z", "2026-13-01", "2026-02-31"]) {
      const res = await post({
        request: jsonRequest("http://localhost/api/items/hab-3/habit-logs", "POST", {
          date: badDate,
        }),
        params: { id: "hab-3" },
      });
      expect(res.status).toBe(400);
      expect(habitLogs).toHaveLength(0);
    }
  });

  it("GET /api/preferences returns effective timezone and never exposes aiApiKey", async () => {
    const { get } = getPreferencesHandlers();

    // Unset timezone falls back to effective default (Asia/Ho_Chi_Minh)
    settings.set(
      "prefs-user-1",
      JSON.stringify({ currency: "VND", aiApiKey: encryptSecret("sk-secret-key") }),
    );
    const defaultRes = await get({
      request: jsonRequest("http://localhost/api/preferences", "GET"),
    });
    expect(defaultRes.status).toBe(200);
    const defaultBody = (await defaultRes.json()) as Record<string, unknown>;
    expect(defaultBody.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(defaultBody.hasApiKey).toBe(true);
    expect("aiApiKey" in defaultBody).toBe(false);

    // Saved valid timezone is returned directly
    settings.set("prefs-user-1", JSON.stringify({ timezone: "America/Los_Angeles" }));
    const savedRes = await get({
      request: jsonRequest("http://localhost/api/preferences", "GET"),
    });
    expect(savedRes.status).toBe(200);
    const savedBody = (await savedRes.json()) as Record<string, unknown>;
    expect(savedBody.timezone).toBe("America/Los_Angeles");
    expect("aiApiKey" in savedBody).toBe(false);

    // Stored non-IANA offset falls back to effective default timezone on GET
    settings.set("prefs-user-1", JSON.stringify({ timezone: "+05:30" }));
    const offsetRes = await get({
      request: jsonRequest("http://localhost/api/preferences", "GET"),
    });
    expect(offsetRes.status).toBe(200);
    const offsetBody = (await offsetRes.json()) as Record<string, unknown>;
    expect(offsetBody.timezone).toBe("Asia/Ho_Chi_Minh");
  });

  it("PATCH /api/preferences rejects non-IANA timezones and numeric offsets with 400 and accepts valid zones", async () => {
    const { patch } = getPreferencesHandlers();

    for (const invalidTz of ["Mars/Base", "+05:30", "-07:00", "+00:00", "+05", "−05:30"]) {
      const invalidRes = await patch({
        request: jsonRequest("http://localhost/api/preferences", "PATCH", {
          timezone: invalidTz,
        }),
      });
      expect(invalidRes.status).toBe(400);
      expect(mockDb.setting.upsert).not.toHaveBeenCalled();
    }

    for (const tz of [
      "Asia/Ho_Chi_Minh",
      "America/Los_Angeles",
      "UTC",
      "Etc/GMT+5",
      "Asia/Saigon",
    ]) {
      const okRes = await patch({
        request: jsonRequest("http://localhost/api/preferences", "PATCH", { timezone: tz }),
      });
      expect(okRes.status).toBe(200);
      const body = (await okRes.json()) as Record<string, unknown>;
      expect(body.timezone).toBe(tz);
      expect("aiApiKey" in body).toBe(false);
    }

    // Partial PATCH without timezone still returns effective timezone
    settings.clear();
    const partialRes = await patch({
      request: jsonRequest("http://localhost/api/preferences", "PATCH", { currency: "USD" }),
    });
    expect(partialRes.status).toBe(200);
    const partialBody = (await partialRes.json()) as Record<string, unknown>;
    expect(partialBody.currency).toBe("USD");
    expect(partialBody.timezone).toBe("Asia/Ho_Chi_Minh");
  });

  it("explicit timezone day key POST matches server no-date POST", async () => {
    expect(formatDateKeyInTimezone(new Date("2026-07-01T16:00:00.000Z"), "Asia/Ho_Chi_Minh")).toBe(
      "2026-07-01",
    );
    expect(
      formatDateKeyInTimezone(new Date("2026-07-01T16:00:00.000Z"), "America/Los_Angeles"),
    ).toBe("2026-07-01");
    expect(formatDateKeyInTimezone(new Date("2026-07-01T18:00:00.000Z"), "Asia/Ho_Chi_Minh")).toBe(
      "2026-07-02",
    );
    expect(
      formatDateKeyInTimezone(new Date("2026-07-01T18:00:00.000Z"), "America/Los_Angeles"),
    ).toBe("2026-07-01");
    expect(formatDateKeyInTimezone(new Date("2026-07-01T02:00:00.000Z"), "Asia/Ho_Chi_Minh")).toBe(
      "2026-07-01",
    );
    expect(
      formatDateKeyInTimezone(new Date("2026-07-01T02:00:00.000Z"), "America/Los_Angeles"),
    ).toBe("2026-06-30");

    vi.useFakeTimers();
    const instant = new Date("2026-07-01T18:00:00.000Z");
    vi.setSystemTime(instant);

    const { post } = getHabitLogsHandlers();

    for (const tz of ["Asia/Ho_Chi_Minh", "America/Los_Angeles"] as const) {
      habitLogs = [];
      settings.set("prefs-user-1", JSON.stringify({ timezone: tz }));

      const clientKey = formatDateKeyInTimezone(instant, tz);
      const clientRes = await post({
        request: jsonRequest("http://localhost/api/items/hab-client/habit-logs", "POST", {
          date: clientKey,
        }),
        params: { id: "hab-client" },
      });
      expect(clientRes.status).toBe(200);
      const clientBody = (await clientRes.json()) as { logged: boolean; log: { date: string } };
      expect(clientBody.logged).toBe(true);

      const serverRes = await post({
        request: jsonRequest("http://localhost/api/items/hab-server/habit-logs", "POST", {}),
        params: { id: "hab-server" },
      });
      expect(serverRes.status).toBe(200);
      const serverBody = (await serverRes.json()) as { logged: boolean; log: { date: string } };
      expect(serverBody.logged).toBe(true);
      expect(clientBody.log.date).toBe(serverBody.log.date);
    }
  });

  it("POST level: same level removes, other level switches in place, one row per day", async () => {
    const { post } = getHabitLogsHandlers();
    const send = async (body: Record<string, unknown>) => {
      const res = await post({
        request: jsonRequest("http://localhost/api/items/hab-lvl/habit-logs", "POST", {
          date: "2026-07-01",
          ...body,
        }),
        params: { id: "hab-lvl" },
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { logged: boolean; level: string | null };
    };

    expect(await send({ level: "minimum" })).toMatchObject({ logged: true, level: "minimum" });
    expect(habitLogs).toMatchObject([{ level: "minimum", value: 1 }]);
    habitLogs[0]!.note = "kept";

    expect(await send({ level: "normal" })).toMatchObject({ logged: true, level: "normal" });
    expect(habitLogs).toHaveLength(1);
    expect(habitLogs[0]).toMatchObject({ level: "normal", value: 1, note: "kept" });

    // No level means "normal": same level as stored, so it unchecks
    expect(await send({})).toEqual({ logged: false, level: null });
    expect(habitLogs).toHaveLength(0);

    expect(await send({})).toMatchObject({ logged: true, level: "normal" });
    expect(await send({ level: "minimum" })).toMatchObject({ logged: true, level: "minimum" });
    expect(await send({ level: "minimum" })).toEqual({ logged: false, level: null });
    expect(habitLogs).toHaveLength(0);
  });

  it("AI toggleHabit level switch keeps and reports the stored value and note, ignoring the input value", async () => {
    habitLogs.push({
      id: "hlog-val",
      itemId: "hab-val",
      date: new Date("2026-07-01T00:00:00.000Z"),
      value: 8,
      note: "kept",
      level: "normal",
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
    });
    const tools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    const aiExecute = tools.toggleHabit.execute;
    if (!aiExecute) throw new Error("toggleHabit execute handler missing");
    const ctx = { toolCallId: "test-val", messages: [], context: {} };

    const switched = await aiExecute(
      { itemId: "hab-val", date: "2026-07-01", level: "minimum", value: 3 },
      ctx,
    );
    expect(switched).toMatchObject({ logged: true, level: "minimum", value: 8 });
    expect(habitLogs).toMatchObject([{ level: "minimum", value: 8, note: "kept" }]);

    const removed = await aiExecute(
      { itemId: "hab-val", date: "2026-07-01", level: "minimum" },
      ctx,
    );
    expect(removed).toMatchObject({ logged: false, value: 0 });
  });

  it("POST rejects an unknown level with 400", async () => {
    const { post } = getHabitLogsHandlers();
    const res = await post({
      request: jsonRequest("http://localhost/api/items/hab-lvl/habit-logs", "POST", {
        level: "partial",
      }),
      params: { id: "hab-lvl" },
    });
    expect(res.status).toBe(400);
    expect(habitLogs).toHaveLength(0);
  });
});
