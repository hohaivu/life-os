import { createFileRoute } from "@tanstack/react-router";
import { ok, parseBody } from "@/lib/api";
import { withApiAuthParams } from "@/lib/api-auth";
import { handleFinanceServiceError } from "@/lib/services/finance";
import { deleteFinanceAccount, updateFinanceAccount } from "@/lib/services/finance-accounts";

export const Route = createFileRoute("/api/finance/accounts/$id")({
  server: {
    handlers: {
      // PATCH /api/finance/accounts/[id]
      PATCH: withApiAuthParams(async ({ request, params }) => {
        const body = await parseBody(request);
        try {
          const account = await updateFinanceAccount(params.id, body);
          return ok({ account });
        } catch (err) {
          return handleFinanceServiceError(err);
        }
      }),

      // DELETE /api/finance/accounts/[id]
      DELETE: withApiAuthParams(async ({ params }) => {
        try {
          await deleteFinanceAccount(params.id);
          return ok({ ok: true });
        } catch (err) {
          return handleFinanceServiceError(err);
        }
      }),
    },
  },
});
