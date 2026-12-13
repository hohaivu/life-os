import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { FinanceServiceError } from "@/lib/services/finance";
import { payInstallmentItem } from "@/lib/services/finance-installments";
import { payInstallmentSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/finance/installments/$id/pay")({
  server: {
    handlers: {
      // POST /api/finance/installments/:id/pay
      POST: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        if (!id) return bad("Installment id is required", 400);

        const parsed = await parseValidatedBody(request, payInstallmentSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        try {
          const result = await payInstallmentItem({
            id,
            logTransaction: parsed.data.logTransaction,
            occurredAt: parsed.data.occurredAt,
            expectedPaidCount: parsed.data.expectedPaidCount,
            userId: auth.via === "session" ? auth.userId : undefined,
          });
          return ok(result);
        } catch (err) {
          if (err instanceof FinanceServiceError) {
            return err.status === 404 ? notFound(err.message) : bad(err.message, err.status);
          }
          const msg = err instanceof Error ? err.message : "Failed to record installment payment";
          return bad(msg, 500);
        }
      },
    },
  },
});
