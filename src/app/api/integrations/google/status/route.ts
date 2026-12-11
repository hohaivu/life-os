import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { isGoogleCalendarConfigured } from "@/lib/calendar/google-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/integrations/google/status
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const configured = isGoogleCalendarConfigured();
  const state =
    auth.via === "session"
      ? await db.calendarSyncState.findUnique({ where: { userId: auth.userId } })
      : await db.calendarSyncState.findFirst({ orderBy: { updatedAt: "desc" } });

  return ok({
    configured,
    connected: Boolean(state),
    calendarId: state?.calendarId ?? null,
    lastSyncedAt: state?.lastSyncedAt ? state.lastSyncedAt.toISOString() : null,
    enabled: state?.enabled ?? false,
  });
}
