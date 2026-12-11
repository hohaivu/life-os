import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/actions/")({
  server: {
    handlers: {
      // GET /api/actions?status=pending
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const statusParam = getSearchParams(request).get("status")?.trim() || "pending";
        const where = statusParam === "all" ? {} : { status: statusParam };

        const actions = await db.pendingAction.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: 50,
        });

        return ok({ actions });
      },
    },
  },
});
