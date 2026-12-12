import { createFileRoute } from "@tanstack/react-router";
import { loadDecryptedAiPreferences } from "@/lib/ai/provider";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { runScheduler } from "@/lib/services/scheduler";

export const Route = createFileRoute("/api/scheduler")({
  server: {
    handlers: {
      // POST /api/scheduler — advances recurring items and computes gentle 7-day habit consistency
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const prefs = await loadDecryptedAiPreferences(auth.userId);
        const timezone = getEffectiveTimezone(prefs.timezone);
        const result = await runScheduler(db, new Date(), timezone);
        return ok(result);
      },
    },
  },
});
