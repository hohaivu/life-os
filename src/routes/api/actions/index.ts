import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { pendingActionListWhere } from "@/lib/services/pending-actions";

export const Route = createFileRoute("/api/actions/")({
  server: {
    handlers: {
      // GET /api/actions?status=pending
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const statusParam = getSearchParams(request).get("status")?.trim() || "pending";

        const actions = await db.pendingAction.findMany({
          where: pendingActionListWhere(statusParam),
          orderBy: { createdAt: "desc" },
          take: 50,
        });

        return ok({ actions });
      },
    },
  },
});
