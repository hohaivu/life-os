import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createFinanceAccountSchema } from "@/lib/validators";
import { serializeAccount } from "@/lib/services/finance";

export const Route = createFileRoute("/api/finance/accounts")({
  server: {
    handlers: {
      // GET /api/finance/accounts
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const accounts = await db.financeAccount.findMany({
          orderBy: { createdAt: "asc" },
        });

        return ok({ accounts: accounts.map(serializeAccount) });
      },

      // POST /api/finance/accounts
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const body = await parseBody(request);
        const parsed = createFinanceAccountSchema.safeParse(body);
        if (!parsed.success) {
          return bad(parsed.error.issues[0]?.message || "Invalid account payload", 400);
        }

        const account = await db.financeAccount.create({
          data: parsed.data,
        });

        return ok({ account: serializeAccount(account) });
      },
    },
  },
});
