import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { upsertFinanceBudgetSchema } from "@/lib/validators";
import { serializeBudget } from "@/lib/services/finance";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/finance/budgets?month=YYYY-MM
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const month = req.nextUrl.searchParams.get("month");
  const budgets = await db.financeBudget.findMany({
    where: month ? { month } : undefined,
    orderBy: [{ month: "desc" }, { category: "asc" }],
  });

  return ok({ budgets: budgets.map(serializeBudget) });
}

// POST /api/finance/budgets
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
  const parsed = upsertFinanceBudgetSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid budget payload", 400);
  }

  const { month, category, limitAmount, currency } = parsed.data;
  const budget = await db.financeBudget.upsert({
    where: {
      month_category: { month, category },
    },
    update: {
      limitAmount,
      currency,
    },
    create: {
      month,
      category,
      limitAmount,
      currency,
    },
  });

  return ok({ budget: serializeBudget(budget) });
}

// DELETE /api/finance/budgets?id=...
export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) {
    return bad("Budget id is required", 400);
  }

  await db.financeBudget.delete({ where: { id } }).catch(() => null);
  return ok({ ok: true });
}
