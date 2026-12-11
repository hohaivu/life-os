import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/integrations/google/disconnect")({
  server: {
    handlers: {
      // DELETE /api/integrations/google/disconnect
      DELETE: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        if (auth.via === "session") {
          await db.calendarSyncState.deleteMany({ where: { userId: auth.userId } });
        } else {
          await db.calendarSyncState.deleteMany({});
        }

        return ok({ ok: true });
      },
    },
  },
});
