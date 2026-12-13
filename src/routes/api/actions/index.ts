import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, getSearchParams } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { pendingActionListWhere } from "@/lib/services/pending-actions";

export const Route = createFileRoute("/api/actions/")({
  server: {
    handlers: {
      // GET /api/actions?status=pending
      GET: withApiAuth(async ({ request }) => {
        const statusParam = getSearchParams(request).get("status")?.trim() || "pending";

        const actions = await db.pendingAction.findMany({
          where: pendingActionListWhere(statusParam),
          orderBy: { createdAt: "desc" },
          take: 50,
        });

        return ok({ actions });
      }),
    },
  },
});
