import crypto from "node:crypto";
import { google, type calendar_v3 } from "googleapis";
import { db } from "@/lib/db";
import { getSessionSecret } from "@/lib/auth";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const OAUTH_SCOPES = ["https://www.googleapis.com/auth/calendar.events"];
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface GoogleSyncResult {
  pulled: number;
  pushed: number;
  deleted: number;
  lastSyncedAt: string;
}

export function getGoogleRedirectUri(): string | null {
  const explicit = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  const appBase = process.env.APP_BASE_URL?.trim();
  if (appBase) {
    return `${appBase.replace(/\/+$/, "")}/api/integrations/google/callback`;
  }
  return null;
}

export function isGoogleCalendarConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    getGoogleRedirectUri(),
  );
}

export function createGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = getGoogleRedirectUri();

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Google Calendar OAuth environment variables are not configured");
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getGoogleAuthUrl(state: string): string {
  const oauth2 = createGoogleOAuthClient();
  return oauth2.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: OAUTH_SCOPES,
    state,
  });
}

export function signOAuthState(userId: string): string {
  const payload = JSON.stringify({
    userId,
    nonce: crypto.randomBytes(16).toString("hex"),
    exp: Date.now() + OAUTH_STATE_TTL_MS,
  });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payloadB64)
    .digest("hex");
  return `${payloadB64}.${signature}`;
}

export function verifyOAuthState(state: string): { userId: string } | null {
  try {
    if (!state || typeof state !== "string") return null;
    const dotIndex = state.indexOf(".");
    if (dotIndex <= 0) return null;

    const payloadB64 = state.slice(0, dotIndex);
    const signatureHex = state.slice(dotIndex + 1);
    if (!/^[0-9a-f]{64}$/i.test(signatureHex)) return null;

    const expectedBuf = crypto.createHmac("sha256", getSessionSecret()).update(payloadB64).digest();
    const sigBuf = Buffer.from(signatureHex, "hex");
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      userId?: unknown;
      exp?: unknown;
    };
    if (
      typeof decoded.userId !== "string" ||
      !decoded.userId ||
      typeof decoded.exp !== "number" ||
      Date.now() > decoded.exp
    ) {
      return null;
    }

    return { userId: decoded.userId };
  } catch {
    return null;
  }
}

function getHttpErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const record = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  if (typeof record.status === "number") return record.status;
  if (typeof record.code === "number") return record.code;
  if (typeof record.response?.status === "number") return record.response.status;
  return null;
}

function parseGoogleEventDate(bound?: calendar_v3.Schema$EventDateTime): Date | null {
  if (!bound) return null;
  if (bound.dateTime) {
    const parsed = new Date(bound.dateTime);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (bound.date) {
    const parsed = new Date(`${bound.date}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function computeDurationMinutes(start: Date | null, end: Date | null): number | null {
  if (!start || !end) return null;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs <= 0) return null;
  return Math.max(1, Math.round(diffMs / 60000));
}

async function listEventsWindow(
  calendar: calendar_v3.Calendar,
  calendarId: string,
  syncToken: string | null,
): Promise<{
  events: calendar_v3.Schema$Event[];
  nextSyncToken: string | null;
  resetSyncToken: boolean;
}> {
  const fetchPages = async (token: string | null) => {
    const events: calendar_v3.Schema$Event[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;

    const now = Date.now();
    const timeMin = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const timeMax = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

    do {
      const params: calendar_v3.Params$Resource$Events$List = token
        ? {
            calendarId,
            syncToken: token,
            singleEvents: true,
            maxResults: 250,
            pageToken,
          }
        : {
            calendarId,
            timeMin,
            timeMax,
            singleEvents: true,
            maxResults: 250,
            pageToken,
          };

      const res = await calendar.events.list(params);
      if (res.data.items?.length) {
        events.push(...res.data.items);
      }
      pageToken = res.data.nextPageToken || undefined;
      if (res.data.nextSyncToken) {
        nextSyncToken = res.data.nextSyncToken;
      }
    } while (pageToken);

    return { events, nextSyncToken };
  };

  if (syncToken) {
    try {
      const res = await fetchPages(syncToken);
      return { ...res, resetSyncToken: false };
    } catch (err) {
      if (getHttpErrorStatus(err) === 410) {
        const fallback = await fetchPages(null);
        return { ...fallback, resetSyncToken: true };
      }
      throw err;
    }
  }

  const res = await fetchPages(null);
  return { ...res, resetSyncToken: false };
}

async function resolveDefaultEventDomainId(): Promise<string | null> {
  const work = await db.domain.findFirst({ where: { key: "work" }, select: { id: true } });
  if (work) return work.id;
  const life = await db.domain.findFirst({ where: { key: "life" }, select: { id: true } });
  return life?.id ?? null;
}

export async function syncGoogleCalendar(userId?: string): Promise<GoogleSyncResult> {
  const syncState = userId
    ? await db.calendarSyncState.findUnique({ where: { userId } })
    : await db.calendarSyncState.findFirst({
        where: { enabled: true },
        orderBy: { updatedAt: "desc" },
      });

  if (!syncState || !syncState.enabled) {
    return {
      pulled: 0,
      pushed: 0,
      deleted: 0,
      lastSyncedAt: syncState?.lastSyncedAt?.toISOString() ?? new Date().toISOString(),
    };
  }

  const oauth2 = createGoogleOAuthClient();
  const accessToken = decryptSecret(syncState.accessTokenEnc);
  const refreshToken = syncState.refreshTokenEnc
    ? decryptSecret(syncState.refreshTokenEnc)
    : undefined;

  oauth2.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken,
    expiry_date: syncState.tokenExpiry ? syncState.tokenExpiry.getTime() : undefined,
  });

  oauth2.on("tokens", (tokens) => {
    const updateData: {
      accessTokenEnc?: string;
      refreshTokenEnc?: string;
      tokenExpiry?: Date | null;
    } = {};

    if (tokens.access_token) {
      updateData.accessTokenEnc = encryptSecret(tokens.access_token);
    }
    if (tokens.refresh_token) {
      updateData.refreshTokenEnc = encryptSecret(tokens.refresh_token);
    }
    if (typeof tokens.expiry_date === "number") {
      updateData.tokenExpiry = new Date(tokens.expiry_date);
    }

    if (Object.keys(updateData).length > 0) {
      void db.calendarSyncState
        .update({
          where: { id: syncState.id },
          data: updateData,
        })
        .catch(() => {});
    }
  });

  const calendar = google.calendar({ version: "v3", auth: oauth2 });
  const calendarId = syncState.calendarId || "primary";

  // 1. Pull (Google -> Life OS)
  const { events, nextSyncToken, resetSyncToken } = await listEventsWindow(
    calendar,
    calendarId,
    syncState.syncToken,
  );

  const pulledItemIds = new Set<string>();
  let pulled = 0;
  let deleted = 0;
  let defaultDomainId: string | null | undefined;

  for (const event of events) {
    const eventId = event.id;
    if (!eventId) continue;

    const existing = await db.item.findUnique({
      where: { externalEventId: eventId },
    });
    const lifeOsItemId = event.extendedProperties?.private?.lifeOsItemId;

    if (event.status === "cancelled") {
      const target =
        existing ??
        (lifeOsItemId ? await db.item.findUnique({ where: { id: lifeOsItemId } }) : null);
      if (target) {
        if (target.type === "event") {
          await db.item.delete({ where: { id: target.id } });
        } else {
          await db.item.update({
            where: { id: target.id },
            data: {
              status: "archived",
              externalEtag: event.etag ?? target.externalEtag,
            },
          });
        }
        pulledItemIds.add(target.id);
        deleted++;
      }
      continue;
    }

    // Echo guard: skip when remote etag already matches local externalEtag
    if (event.etag && existing?.externalEtag === event.etag) {
      continue;
    }

    const startAt = parseGoogleEventDate(event.start);
    const endAt = parseGoogleEventDate(event.end);
    const durationMinutes = computeDurationMinutes(startAt, endAt);
    const allDay = !event.start?.dateTime && Boolean(event.start?.date);

    if (lifeOsItemId) {
      const linkedTask =
        existing?.id === lifeOsItemId
          ? existing
          : await db.item.findUnique({ where: { id: lifeOsItemId } });

      if (linkedTask) {
        if (event.etag && linkedTask.externalEtag === event.etag) {
          continue;
        }

        await db.item.update({
          where: { id: linkedTask.id },
          data: {
            timeBlockStart: startAt,
            timeBlockEnd: endAt,
            allDay,
            scheduledAt: startAt,
            durationMinutes,
            externalEventId: eventId,
            externalCalendarId: calendarId,
            externalEtag: event.etag ?? null,
          },
        });
        pulledItemIds.add(linkedTask.id);
        pulled++;
        continue;
      }
    }

    if (existing) {
      const updated = await db.item.update({
        where: { id: existing.id },
        data: {
          title: event.summary || existing.title,
          content: event.description ?? existing.content,
          timeBlockStart: startAt,
          timeBlockEnd: endAt,
          allDay,
          scheduledAt: startAt,
          durationMinutes,
          externalCalendarId: calendarId,
          externalEtag: event.etag ?? null,
          status: existing.status === "archived" ? "active" : existing.status,
        },
      });
      pulledItemIds.add(updated.id);
    } else {
      if (defaultDomainId === undefined) {
        defaultDomainId = await resolveDefaultEventDomainId();
      }
      const created = await db.item.create({
        data: {
          type: "event",
          title: event.summary || "Untitled Event",
          content: event.description ?? null,
          status: "active",
          domainId: defaultDomainId,
          externalEventId: eventId,
          externalCalendarId: calendarId,
          externalEtag: event.etag ?? null,
          timeBlockStart: startAt,
          timeBlockEnd: endAt,
          allDay,
          scheduledAt: startAt,
          durationMinutes,
        },
      });
      pulledItemIds.add(created.id);
    }
    pulled++;
  }

  // 2. Push (Life OS -> Google)
  const pushCandidates = await db.item.findMany({
    where: {
      status: "active",
      timeBlockStart: { not: null },
      timeBlockEnd: { not: null },
      ...(syncState.lastSyncedAt
        ? {
            OR: [{ externalEventId: null }, { updatedAt: { gt: syncState.lastSyncedAt } }],
          }
        : {}),
    },
  });

  let pushed = 0;
  for (const item of pushCandidates) {
    if (pulledItemIds.has(item.id)) continue;
    if (!item.timeBlockStart || !item.timeBlockEnd) continue;

    const requestBody: calendar_v3.Schema$Event = {
      summary: item.title,
      description: item.content ?? undefined,
      start: { dateTime: new Date(item.timeBlockStart).toISOString() },
      end: { dateTime: new Date(item.timeBlockEnd).toISOString() },
      extendedProperties: {
        private: {
          lifeOsItemId: item.id,
        },
      },
    };

    let syncedEvent: calendar_v3.Schema$Event | null = null;
    if (item.externalEventId) {
      try {
        const res = await calendar.events.patch({
          calendarId,
          eventId: item.externalEventId,
          requestBody,
        });
        syncedEvent = res.data;
      } catch (err) {
        const status = getHttpErrorStatus(err);
        if (status === 404 || status === 410) {
          const res = await calendar.events.insert({
            calendarId,
            requestBody,
          });
          syncedEvent = res.data;
        } else {
          throw err;
        }
      }
    } else {
      const res = await calendar.events.insert({
        calendarId,
        requestBody,
      });
      syncedEvent = res.data;
    }

    await db.item.update({
      where: { id: item.id },
      data: {
        externalEventId: syncedEvent?.id ?? item.externalEventId,
        externalCalendarId: calendarId,
        externalEtag: syncedEvent?.etag ?? item.externalEtag,
      },
    });
    pushed++;
  }

  const lastSyncedAt = new Date();
  await db.calendarSyncState.update({
    where: { id: syncState.id },
    data: {
      syncToken: nextSyncToken ?? (resetSyncToken ? null : syncState.syncToken),
      lastSyncedAt,
    },
  });

  return {
    pulled,
    pushed,
    deleted,
    lastSyncedAt: lastSyncedAt.toISOString(),
  };
}
