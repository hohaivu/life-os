import { createFileRoute } from "@tanstack/react-router";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { runScheduler } from "@/lib/services/scheduler";

export const Route = createFileRoute("/api/scheduler")({
  server: {
    handlers: {
      // POST /api/scheduler — advances recurring items and computes gentle 7-day habit consistency
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const result = await runScheduler();
        return ok(result);
      },
    },
  },
});
