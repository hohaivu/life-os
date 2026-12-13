import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  applyCleanSlate,
  dismissCleanSlate,
  getCleanSlatePreview,
  undoCleanSlate,
} from "@/lib/services/clean-slate";
import { loadUserTimezone } from "@/lib/services/life";
import { cleanSlateActionSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/clean-slate")({
  server: {
    handlers: {
      // GET /api/clean-slate — read-only preview of Clean Slate candidates
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const timezone = await loadUserTimezone(auth.userId);
        const preview = await getCleanSlatePreview(db, new Date(), timezone);
        return ok(preview);
      },

      // POST /api/clean-slate — apply, undo, or dismiss Clean Slate
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, cleanSlateActionSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const now = new Date();
        const body = parsed.data;

        if (body.action === "dismiss") {
          const result = await dismissCleanSlate(db, now);
          return ok(result);
        }

        if (body.action === "undo") {
          const result = await undoCleanSlate(db);
          return ok(result);
        }

        const timezone = await loadUserTimezone(auth.userId);
        const result = await applyCleanSlate(db, now, timezone, {
          snooze: body.snooze,
          clearDate: body.clearDate,
          expireActions: body.expireActions,
        });
        return ok(result);
      },
    },
  },
});
