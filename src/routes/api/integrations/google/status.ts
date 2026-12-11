import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { isGoogleCalendarConfigured } from "@/lib/calendar/google-sync";

export const Route = createFileRoute("/api/integrations/google/status")({
  server: {
    handlers: {
      // GET /api/integrations/google/status
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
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
      },
    },
  },
});
