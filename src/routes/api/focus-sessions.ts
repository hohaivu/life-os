import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { getTodayFocusStats, recordFocusSession } from "@/lib/services/focus-sessions";
import { loadUserTimezone } from "@/lib/services/life";
import { createFocusSessionSchema } from "@/lib/validators";
import type { FocusTodayDTO } from "@/types/life-os";

export const Route = createFileRoute("/api/focus-sessions")({
  server: {
    handlers: {
      // GET /api/focus-sessions — today's { sessions, minutes } in the user's timezone
      GET: withApiAuth(async ({ auth }) => {
        const stats: FocusTodayDTO = await getTodayFocusStats(await loadUserTimezone(auth.userId));
        return ok(stats);
      }),
      // POST /api/focus-sessions — record one completed session, return fresh day totals
      POST: withApiAuth(async ({ request, auth }) => {
        const parsed = await parseValidatedBody(request, createFocusSessionSchema);
        if (!parsed.success) return bad(parsed.error, 400);
        await recordFocusSession(parsed.data);
        const stats: FocusTodayDTO = await getTodayFocusStats(await loadUserTimezone(auth.userId));
        return ok(stats);
      }),
    },
  },
});
