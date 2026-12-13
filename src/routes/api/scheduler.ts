import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { resolveUserTimezone } from "@/lib/services/preferences";
import { runScheduler } from "@/lib/services/scheduler";

export const Route = createFileRoute("/api/scheduler")({
  server: {
    handlers: {
      // POST /api/scheduler — advances recurring items and computes gentle 7-day habit consistency
      POST: withApiAuth(async ({ auth }) => {
        const timezone = await resolveUserTimezone(auth.userId);
        const result = await runScheduler(db, new Date(), timezone);
        return ok(result);
      }),
    },
  },
});
