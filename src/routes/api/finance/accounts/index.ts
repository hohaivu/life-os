import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createFinanceAccount, listFinanceAccounts } from "@/lib/services/finance-accounts";
import { FinanceServiceError } from "@/lib/services/finance-installments";

export const Route = createFileRoute("/api/finance/accounts/")({
  server: {
    handlers: {
      // GET /api/finance/accounts
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const accounts = await listFinanceAccounts();
        return ok({ accounts });
      },

      // POST /api/finance/accounts
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const body = await parseBody(request);
        try {
          const account = await createFinanceAccount(body);
          return ok({ account });
        } catch (err) {
          if (err instanceof FinanceServiceError) {
            return bad(err.message, err.status);
          }
          throw err;
        }
      },
    },
  },
});
