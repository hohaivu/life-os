import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockEventsList, mockEventsInsert, mockEventsPatch, mockOAuth2Instance, mockDb } =
  vi.hoisted(() => {
    const eventsList = vi.fn();
    const eventsInsert = vi.fn();
    const eventsPatch = vi.fn();
    const oauth2Instance = {
      generateAuthUrl: vi.fn(() => "https://accounts.google.com/o/oauth2/v2/auth"),
      setCredentials: vi.fn(),
      on: vi.fn(),
      getToken: vi.fn(),
    };

    const dbMock = {
      calendarSyncState: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        update: vi.fn(async () => ({})),
      },
      item: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      domain: {
        findFirst: vi.fn(),
      },
    };

    return {
      mockEventsList: eventsList,
      mockEventsInsert: eventsInsert,
      mockEventsPatch: eventsPatch,
      mockOAuth2Instance: oauth2Instance,
      mockDb: dbMock,
    };
  });

vi.mock("googleapis", () => ({
  google: {
    auth: {
      OAuth2: vi.fn(function () {
        return mockOAuth2Instance;
      }),
    },
    calendar: vi.fn(() => ({
      events: {
        list: mockEventsList,
        insert: mockEventsInsert,
        patch: mockEventsPatch,
      },
    })),
  },
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

import {
  isGoogleCalendarConfigured,
  signOAuthState,
  syncGoogleCalendar,
  verifyOAuthState,
} from "@/lib/calendar/google-sync";

describe("google calendar sync service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    process.env.GOOGLE_REDIRECT_URI = "http://localhost:3000/api/integrations/google/callback";
    delete process.env.APP_BASE_URL;
  });

  it("checks configuration with explicit redirect URI or APP_BASE_URL fallback", () => {
    expect(isGoogleCalendarConfigured()).toBe(true);

    delete process.env.GOOGLE_REDIRECT_URI;
    expect(isGoogleCalendarConfigured()).toBe(false);

    process.env.APP_BASE_URL = "https://lifeos.example.com/";
    expect(isGoogleCalendarConfigured()).toBe(true);

    delete process.env.GOOGLE_CLIENT_SECRET;
    expect(isGoogleCalendarConfigured()).toBe(false);
  });

  it("signs and verifies OAuth CSRF state with timing-safe HMAC-SHA256", () => {
    const state = signOAuthState("user-123");
    expect(verifyOAuthState(state)).toEqual({ userId: "user-123" });

    // Tampered payload
    const [payloadB64, sig] = state.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ userId: "attacker", nonce: "x", exp: Date.now() + 60_000 }),
      "utf8",
    ).toString("base64url");
    expect(verifyOAuthState(`${tamperedPayload}.${sig}`)).toBeNull();

    // Tampered signature
    expect(verifyOAuthState(`${payloadB64}.${"0".repeat(64)}`)).toBeNull();
    expect(verifyOAuthState("malformed")).toBeNull();
  });

  it("skips unchanged echo events matching externalEtag, handles cancelled events, and avoids re-pushing pulled items", async () => {
    const lastSyncedAt = new Date("2026-12-10T08:00:00.000Z");

    mockDb.calendarSyncState.findUnique.mockResolvedValue({
      id: "sync-1",
      userId: "user-1",
      calendarId: "primary",
      accessTokenEnc: "plain-access",
      refreshTokenEnc: "plain-refresh",
      tokenExpiry: null,
      syncToken: "sync-tok-1",
      lastSyncedAt,
      enabled: true,
    });

    mockEventsList.mockResolvedValueOnce({
      data: {
        items: [
          // 1. Unchanged echo -> must be skipped
          {
            id: "gcal-echo",
            etag: '"etag-unchanged"',
            status: "confirmed",
            summary: "Echo meeting",
            start: { dateTime: "2026-12-11T09:00:00.000Z" },
            end: { dateTime: "2026-12-11T10:00:00.000Z" },
          },
          // 2. Cancelled event -> must delete matching event item
          {
            id: "gcal-cancelled",
            etag: '"etag-cancelled"',
            status: "cancelled",
          },
          // 3. Linked Life OS task moved on Google Calendar -> updates task without re-pushing
          {
            id: "gcal-linked",
            etag: '"etag-new-move"',
            status: "confirmed",
            summary: "Deep Work",
            start: { dateTime: "2026-12-11T14:00:00.000Z" },
            end: { dateTime: "2026-12-11T15:30:00.000Z" },
            extendedProperties: { private: { lifeOsItemId: "task-1" } },
          },
        ],
        nextSyncToken: "sync-tok-2",
      },
    });

    mockDb.item.findUnique
      .mockResolvedValueOnce({
        id: "item-echo",
        type: "event",
        externalEventId: "gcal-echo",
        externalEtag: '"etag-unchanged"',
      })
      .mockResolvedValueOnce({
        id: "item-cancelled",
        type: "event",
        externalEventId: "gcal-cancelled",
        externalEtag: '"etag-old"',
      })
      .mockResolvedValueOnce(null) // externalEventId lookup for gcal-linked
      .mockResolvedValueOnce({
        id: "task-1",
        type: "task",
        title: "Deep Work",
        externalEventId: null,
        externalEtag: null,
      });

    // Candidate list in Push step includes task-1 (just pulled!) and task-2 (local new timeblock)
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "task-1",
        type: "task",
        title: "Deep Work",
        content: null,
        status: "active",
        timeBlockStart: new Date("2026-12-11T14:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-11T15:30:00.000Z"),
        externalEventId: "gcal-linked",
        externalEtag: '"etag-new-move"',
      },
      {
        id: "task-2",
        type: "task",
        title: "Write Specs",
        content: "Phase 3 specs",
        status: "active",
        timeBlockStart: new Date("2026-12-11T16:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-11T17:00:00.000Z"),
        externalEventId: null,
        externalEtag: null,
      },
    ]);

    mockEventsInsert.mockResolvedValueOnce({
      data: { id: "gcal-created-2", etag: '"etag-created-2"' },
    });

    const result = await syncGoogleCalendar("user-1");

    expect(result.pulled).toBe(1);
    expect(result.deleted).toBe(1);
    expect(result.pushed).toBe(1);

    // Cancelled event was deleted
    expect(mockDb.item.delete).toHaveBeenCalledWith({ where: { id: "item-cancelled" } });

    // Linked task updated with new time block and externalEtag
    expect(mockDb.item.update).toHaveBeenCalledWith({
      where: { id: "task-1" },
      data: expect.objectContaining({
        timeBlockStart: new Date("2026-12-11T14:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-11T15:30:00.000Z"),
        scheduledAt: new Date("2026-12-11T14:00:00.000Z"),
        durationMinutes: 90,
        externalEventId: "gcal-linked",
        externalEtag: '"etag-new-move"',
      }),
    });

    // Only task-2 was pushed (task-1 excluded from push, echo event not touched)
    expect(mockEventsInsert).toHaveBeenCalledTimes(1);
    expect(mockEventsInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        calendarId: "primary",
        requestBody: expect.objectContaining({
          summary: "Write Specs",
          extendedProperties: { private: { lifeOsItemId: "task-2" } },
        }),
      }),
    );
    expect(mockEventsPatch).not.toHaveBeenCalled();

    expect(mockDb.calendarSyncState.update).toHaveBeenCalledWith({
      where: { id: "sync-1" },
      data: expect.objectContaining({
        syncToken: "sync-tok-2",
      }),
    });
  });

  it("marks a date-only (all-day) event as allDay and a timed event as not", async () => {
    mockDb.calendarSyncState.findUnique.mockResolvedValue({
      id: "sync-1",
      userId: "user-1",
      calendarId: "primary",
      accessTokenEnc: "plain-access",
      refreshTokenEnc: "plain-refresh",
      tokenExpiry: null,
      syncToken: "sync-tok",
      lastSyncedAt: null,
      enabled: true,
    });
    mockEventsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            id: "gcal-birthday",
            etag: '"etag-b"',
            status: "confirmed",
            summary: "Birthday",
            start: { date: "2026-12-11" },
            end: { date: "2026-12-12" },
          },
          {
            id: "gcal-timed",
            etag: '"etag-t"',
            status: "confirmed",
            summary: "Standup",
            start: { dateTime: "2026-12-11T02:00:00.000Z" },
            end: { dateTime: "2026-12-11T02:30:00.000Z" },
          },
        ],
        nextSyncToken: "sync-tok-2",
      },
    });
    mockDb.item.findUnique.mockResolvedValue(null);
    mockDb.domain.findFirst.mockResolvedValue({ id: "dom-work" });
    mockDb.item.create.mockResolvedValueOnce({ id: "ev-b" }).mockResolvedValueOnce({ id: "ev-t" });
    mockDb.item.findMany.mockResolvedValueOnce([]);

    await syncGoogleCalendar("user-1");

    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        externalEventId: "gcal-birthday",
        allDay: true,
        // The item_all_day migration backfills older rows by this UTC-midnight shape.
        timeBlockStart: new Date("2026-12-11T00:00:00.000Z"),
        timeBlockEnd: new Date("2026-12-12T00:00:00.000Z"),
      }),
    });
    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ externalEventId: "gcal-timed", allDay: false }),
    });
  });

  it("backfills allDay in the migration for synced rows with both bounds at UTC midnight", () => {
    const migrationSql = fs.readFileSync(
      path.resolve(process.cwd(), "prisma/migrations/20261214000300_item_all_day/migration.sql"),
      "utf8",
    );
    const backfill = migrationSql.slice(migrationSql.indexOf("UPDATE"));

    expect(backfill).toContain('SET "allDay" = true');
    expect(backfill).toContain('"externalEventId" IS NOT NULL');
    expect(backfill).toContain('"timeBlockEnd" > "timeBlockStart"');
    expect(backfill).toContain(`"timeBlockStart" = date_trunc('day', "timeBlockStart")`);
    expect(backfill).toContain(`"timeBlockEnd" = date_trunc('day', "timeBlockEnd")`);
  });

  it("falls back to -7d..+30d full window pull when syncToken returns 410 Gone", async () => {
    mockDb.calendarSyncState.findUnique.mockResolvedValue({
      id: "sync-1",
      userId: "user-1",
      calendarId: "primary",
      accessTokenEnc: "plain-access",
      refreshTokenEnc: "plain-refresh",
      tokenExpiry: null,
      syncToken: "expired-sync-token",
      lastSyncedAt: new Date("2026-12-01T00:00:00.000Z"),
      enabled: true,
    });

    mockEventsList
      .mockRejectedValueOnce({ code: 410, message: "Sync token is no longer valid" })
      .mockResolvedValueOnce({
        data: {
          items: [
            {
              id: "gcal-fresh-1",
              etag: '"etag-fresh"',
              status: "confirmed",
              summary: "Team Standup",
              start: { dateTime: "2026-12-11T02:00:00.000Z" },
              end: { dateTime: "2026-12-11T02:30:00.000Z" },
            },
          ],
          nextSyncToken: "fresh-sync-token",
        },
      });

    mockDb.item.findUnique.mockResolvedValueOnce(null);
    mockDb.domain.findFirst.mockResolvedValueOnce({ id: "dom-work" });
    mockDb.item.create.mockResolvedValueOnce({ id: "created-ev-1" });
    mockDb.item.findMany.mockResolvedValueOnce([]);

    const result = await syncGoogleCalendar("user-1");

    expect(result.pulled).toBe(1);
    expect(result.pushed).toBe(0);
    expect(result.deleted).toBe(0);

    // First call used syncToken, second call fell back to timeMin/timeMax without syncToken
    expect(mockEventsList).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        calendarId: "primary",
        syncToken: "expired-sync-token",
        singleEvents: true,
        maxResults: 250,
      }),
    );
    const secondCallArgs = mockEventsList.mock.calls[1][0];
    expect(secondCallArgs.syncToken).toBeUndefined();
    expect(typeof secondCallArgs.timeMin).toBe("string");
    expect(typeof secondCallArgs.timeMax).toBe("string");

    expect(mockDb.item.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "event",
        title: "Team Standup",
        domainId: "dom-work",
        externalEventId: "gcal-fresh-1",
        externalEtag: '"etag-fresh"',
        durationMinutes: 30,
      }),
    });

    expect(mockDb.calendarSyncState.update).toHaveBeenCalledWith({
      where: { id: "sync-1" },
      data: expect.objectContaining({
        syncToken: "fresh-sync-token",
      }),
    });
  });
});
