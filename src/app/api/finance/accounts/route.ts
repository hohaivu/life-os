import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createFinanceAccountSchema } from "@/lib/validators";
import { serializeAccount } from "@/lib/services/finance";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/finance/accounts
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const accounts = await db.financeAccount.findMany({
    orderBy: { createdAt: "asc" },
  });

  return ok({ accounts: accounts.map(serializeAccount) });
}

// POST /api/finance/accounts
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
  const parsed = createFinanceAccountSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid account payload", 400);
  }

  const account = await db.financeAccount.create({
    data: parsed.data,
  });

  return ok({ account: serializeAccount(account) });
}
