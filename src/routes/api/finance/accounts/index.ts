import { createFileRoute } from "@tanstack/react-router";
import { ok, parseBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { handleFinanceServiceError } from "@/lib/services/finance";
import { createFinanceAccount, listFinanceAccounts } from "@/lib/services/finance-accounts";

export const Route = createFileRoute("/api/finance/accounts/")({
  server: {
    handlers: {
      // GET /api/finance/accounts
      GET: withApiAuth(async () => {
        const accounts = await listFinanceAccounts();
        return ok({ accounts });
      }),

      // POST /api/finance/accounts
      POST: withApiAuth(async ({ request }) => {
        const body = await parseBody(request);
        try {
          const account = await createFinanceAccount(body);
          return ok({ account });
        } catch (err) {
          return handleFinanceServiceError(err);
        }
      }),
    },
  },
});
