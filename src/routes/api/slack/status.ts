import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, getRequestOrigin } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { getSlackStatus } from "@/lib/slack/client";

export const Route = createFileRoute("/api/slack/status")({
  server: {
    handlers: {
      // GET /api/slack/status
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const origin = getRequestOrigin(request);
        const reqOrigin = origin && origin !== "null" ? origin : undefined;
        const baseUrl = process.env.APP_BASE_URL?.trim() || reqOrigin;

        return ok(getSlackStatus(baseUrl));
      },
    },
  },
});
