import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, getSearchParams } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { getMonthlyFinanceSummary } from "@/lib/services/finance";

export const Route = createFileRoute("/api/finance/summary")({
  server: {
    handlers: {
      // GET /api/finance/summary?month=YYYY-MM
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const month = getSearchParams(request).get("month") || undefined;
        const summary = await getMonthlyFinanceSummary(
          month,
          auth.via === "session" ? auth.userId : undefined,
        );
        return ok(summary);
      },
    },
  },
});
