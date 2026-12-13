import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/notification-policy";

interface PreferencesRouteHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
  PATCH?: (ctx: { request: Request }) => Promise<Response>;
}

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    user: { findFirst: vi.fn() },
    setting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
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

import { Route as PreferencesRoute } from "@/routes/api/preferences";

function getPreferencesHandlers() {
  const server = PreferencesRoute.options.server as
    | { handlers?: PreferencesRouteHandlers }
    | undefined;
  const get = server?.handlers?.GET;
  const patch = server?.handlers?.PATCH;
  if (!get || !patch) throw new Error("PreferencesRoute GET/PATCH handlers missing");
  return { GET: get, PATCH: patch };
}

describe("/api/preferences notifications merge & validation", () => {
  let storedRowValue: string | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    storedRowValue = null;
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    mockDb.setting.findUnique.mockImplementation(async () =>
      storedRowValue ? { id: "prefs-user-1", value: storedRowValue } : null,
    );
    mockDb.setting.upsert.mockImplementation(
      async ({ create, update }: { create: { value: string }; update: { value: string } }) => {
        storedRowValue = update.value ?? create.value;
        return { id: "prefs-user-1", value: storedRowValue };
      },
    );
  });

  it("hydrates default notification prefs on GET for legacy rows missing notifications", async () => {
    storedRowValue = JSON.stringify({ currency: "USD", aiProvider: "openai" });
    const { GET } = getPreferencesHandlers();

    const res = await GET({ request: new Request("http://localhost/api/preferences") });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      currency: "USD",
      aiProvider: "openai",
      notifications: DEFAULT_NOTIFICATION_PREFS,
    });
  });

  it("merges notifications one level deep on PATCH and preserves explicit null quietHours", async () => {
    storedRowValue = JSON.stringify({
      currency: "USD",
      timezone: "Asia/Ho_Chi_Minh",
      notifications: {
        voluntary: true,
        suggestion: false,
        info: true,
        quietMode: true,
        quietHours: { start: "21:30", end: "06:30" },
      },
    });
    const { GET, PATCH } = getPreferencesHandlers();

    const patchVoluntary = await PATCH({
      request: new Request("http://localhost/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifications: { voluntary: false } }),
      }),
    });
    expect(patchVoluntary.status).toBe(200);
    await expect(patchVoluntary.json()).resolves.toMatchObject({
      currency: "USD",
      timezone: "Asia/Ho_Chi_Minh",
      notifications: {
        voluntary: false,
        suggestion: false,
        info: true,
        quietMode: true,
        quietHours: { start: "21:30", end: "06:30" },
      },
    });

    const patchNullHours = await PATCH({
      request: new Request("http://localhost/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifications: { quietHours: null } }),
      }),
    });
    expect(patchNullHours.status).toBe(200);
    await expect(patchNullHours.json()).resolves.toMatchObject({
      notifications: {
        voluntary: false,
        suggestion: false,
        info: true,
        quietMode: true,
        quietHours: null,
      },
    });

    const getRes = await GET({ request: new Request("http://localhost/api/preferences") });
    await expect(getRes.json()).resolves.toMatchObject({
      notifications: {
        voluntary: false,
        suggestion: false,
        info: true,
        quietMode: true,
        quietHours: null,
      },
    });
  });

  it("rejects invalid HH:mm quietHours strings with 400 without writing to the database", async () => {
    const { PATCH } = getPreferencesHandlers();

    for (const invalidStart of ["25:00", "7:00", "22:60", "not-a-time"]) {
      const res = await PATCH({
        request: new Request("http://localhost/api/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            notifications: { quietHours: { start: invalidStart, end: "07:00" } },
          }),
        }),
      });
      expect(res.status).toBe(400);
    }

    expect(mockDb.setting.upsert).not.toHaveBeenCalled();
  });
});

describe("/api/preferences bedtime", () => {
  let storedRowValue: string | null = null;

  function patch(body: Record<string, unknown>) {
    return getPreferencesHandlers().PATCH({
      request: new Request("http://localhost/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  }

  async function getBedtime() {
    const res = await getPreferencesHandlers().GET({
      request: new Request("http://localhost/api/preferences"),
    });
    return ((await res.json()) as { bedtime: unknown }).bedtime;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    storedRowValue = JSON.stringify({ currency: "VND" });
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    mockDb.setting.findUnique.mockImplementation(async () =>
      storedRowValue ? { id: "prefs-user-1", value: storedRowValue } : null,
    );
    mockDb.setting.upsert.mockImplementation(
      async ({ create, update }: { create: { value: string }; update: { value: string } }) => {
        storedRowValue = update.value ?? create.value;
        return { id: "prefs-user-1", value: storedRowValue };
      },
    );
  });

  it("defaults to null for rows without the key and for a fresh install", async () => {
    expect(await getBedtime()).toBeNull();
    storedRowValue = null;
    expect(await getBedtime()).toBeNull();
  });

  it("round-trips set, keep and clear, and rejects non-HH:mm without writing", async () => {
    expect((await patch({ bedtime: "23:00" })).status).toBe(200);
    expect(await getBedtime()).toBe("23:00");

    expect((await patch({ currency: "USD" })).status).toBe(200);
    expect(await getBedtime()).toBe("23:00");

    mockDb.setting.upsert.mockClear();
    expect((await patch({ bedtime: "25:00" })).status).toBe(400);
    expect(mockDb.setting.upsert).not.toHaveBeenCalled();
    expect(await getBedtime()).toBe("23:00");

    expect((await patch({ bedtime: null })).status).toBe(200);
    expect(await getBedtime()).toBeNull();
  });
});
