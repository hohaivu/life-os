import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, notFound, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { deleteFinanceAccount, updateFinanceAccount } from "@/lib/services/finance-accounts";
import { FinanceServiceError } from "@/lib/services/finance-installments";

function handleAccountServiceError(err: unknown): Response {
  if (err instanceof FinanceServiceError) {
    return err.status === 404 ? notFound(err.message) : bad(err.message, err.status);
  }
  throw err;
}

export const Route = createFileRoute("/api/finance/accounts/$id")({
  server: {
    handlers: {
      // PATCH /api/finance/accounts/[id]
      PATCH: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const body = await parseBody(request);
        try {
          const account = await updateFinanceAccount(params.id, body);
          return ok({ account });
        } catch (err) {
          return handleAccountServiceError(err);
        }
      },

      // DELETE /api/finance/accounts/[id]
      DELETE: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        try {
          await deleteFinanceAccount(params.id);
          return ok({ ok: true });
        } catch (err) {
          return handleAccountServiceError(err);
        }
      },
    },
  },
});
