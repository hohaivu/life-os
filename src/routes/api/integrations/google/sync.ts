import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { syncGoogleCalendar } from "@/lib/calendar/google-sync";

function isValidCronBearer(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const token = match[1].trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/integrations/google/sync")({
  server: {
    handlers: {
      // POST /api/integrations/google/sync
      POST: async ({ request }) => {
        const isCron = isValidCronBearer(request);
        const auth = isCron ? null : await requireAuth(request, { allowApiToken: true });
        if (!isCron && !auth) {
          return bad("Unauthorized", 401);
        }

        const userId = auth?.via === "session" ? auth.userId : undefined;
        const result = await syncGoogleCalendar(userId);
        return ok(result);
      },
    },
  },
});
