import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ok, bad, notFound, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { updateFinanceTransactionSchema } from "@/lib/validators";
import { serializeTransaction } from "@/lib/services/finance";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// PATCH /api/finance/transactions/[id]
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const existing = await db.financeTransaction.findUnique({ where: { id } });
  if (!existing) return notFound("Transaction not found");

  const body = await parseBody(req);
  const parsed = updateFinanceTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid transaction update payload", 400);
  }

  const { occurredAt: rawOccurredAt, accountId, projectId, ...rest } = parsed.data;
  const data: Prisma.FinanceTransactionUncheckedUpdateInput = { ...rest };

  if (rawOccurredAt !== undefined) {
    const parsedDate = new Date(rawOccurredAt);
    if (Number.isNaN(parsedDate.getTime())) {
      return bad("Invalid occurredAt date", 400);
    }
    data.occurredAt = parsedDate;
  }

  if (accountId !== undefined) {
    const normalizedAccountId = accountId && accountId.trim() ? accountId.trim() : null;
    if (normalizedAccountId) {
      const account = await db.financeAccount.findUnique({ where: { id: normalizedAccountId }, select: { id: true } });
      if (!account) return bad("Finance account not found", 400);
    }
    data.accountId = normalizedAccountId;
  }

  if (projectId !== undefined) {
    data.projectId = projectId && projectId.trim() ? projectId.trim() : null;
  }

  const transaction = await db.financeTransaction.update({
    where: { id },
    data,
    include: {
      account: { select: { id: true, name: true, type: true, currency: true } },
    },
  });

  return ok({ transaction: serializeTransaction(transaction) });
}

// DELETE /api/finance/transactions/[id]
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  await db.financeTransaction.delete({ where: { id } }).catch(() => null);
  return ok({ ok: true });
}
