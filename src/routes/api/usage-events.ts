import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { usageEventSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/usage-events")({
  server: {
    handlers: {
      // POST /api/usage-events — one passive internal-metrics event from the web client
      // shortcut: no retention, add a deleteMany in the morning cron if rows exceed ~100k.
      POST: withApiAuth(async ({ request }) => {
        const parsed = await parseValidatedBody(request, usageEventSchema);
        if (!parsed.success) return bad(parsed.error, 400);
        await db.usageEvent.create({ data: parsed.data });
        return ok({});
      }),
    },
  },
});
