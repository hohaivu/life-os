import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, getSearchParams } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { MAX_FINANCE_DECIMAL_AMOUNT } from "@/lib/finance-commitments";
import { loadSafeToSpend } from "@/lib/services/finance-safe-to-spend";

export const Route = createFileRoute("/api/finance/safe-to-spend")({
  server: {
    handlers: {
      // GET /api/finance/safe-to-spend?purchase=<positive number>
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const purchaseParam = getSearchParams(request).get("purchase");
        let purchaseAmount: number | undefined;
        if (purchaseParam !== null) {
          const trimmed = purchaseParam.trim();
          const parsed = Number(trimmed);
          if (
            !trimmed ||
            !Number.isFinite(parsed) ||
            parsed <= 0 ||
            parsed > MAX_FINANCE_DECIMAL_AMOUNT
          ) {
            return bad("Invalid purchase amount", 400);
          }
          purchaseAmount = parsed;
        }

        const result = await loadSafeToSpend({
          userId: auth.via === "session" ? auth.userId : undefined,
          purchaseAmount,
        });
        return ok(result);
      },
    },
  },
});
