import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { upsertFinanceBudgetSchema } from "@/lib/validators";
import { serializeBudget } from "@/lib/services/finance";
import { budgetUpdateData } from "@/lib/finance-commitments";

export const Route = createFileRoute("/api/finance/budgets")({
  server: {
    handlers: {
      // GET /api/finance/budgets?month=YYYY-MM
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const month = getSearchParams(request).get("month");
        const budgets = await db.financeBudget.findMany({
          where: month ? { month } : undefined,
          orderBy: [{ month: "desc" }, { category: "asc" }],
        });

        return ok({ budgets: budgets.map(serializeBudget) });
      },

      // POST /api/finance/budgets
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const body = await parseBody(request);
        const parsed = upsertFinanceBudgetSchema.safeParse(body);
        if (!parsed.success) {
          return bad(parsed.error.issues[0]?.message || "Invalid budget payload", 400);
        }

        const { month, category, limitAmount, currency, envelopeType } = parsed.data;
        const budget = await db.financeBudget.upsert({
          where: {
            month_category: { month, category },
          },
          update: budgetUpdateData({ limitAmount, currency, envelopeType }),
          create: { month, category, limitAmount, currency, envelopeType },
        });

        return ok({ budget: serializeBudget(budget) });
      },

      // DELETE /api/finance/budgets?id=...
      DELETE: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const id = getSearchParams(request).get("id")?.trim();
        if (!id) {
          return bad("Budget id is required", 400);
        }

        await db.financeBudget.delete({ where: { id } }).catch(() => null);
        return ok({ ok: true });
      },
    },
  },
});
