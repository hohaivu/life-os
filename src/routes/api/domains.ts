import { createFileRoute } from "@tanstack/react-router";
import { bad, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";

// GET /api/domains
export const Route = createFileRoute("/api/domains")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const domains = await db.domain.findMany({ orderBy: { order: "asc" } });
        return ok({ domains });
      },
    },
  },
});
