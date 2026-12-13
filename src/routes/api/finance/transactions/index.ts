import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createFinanceTransactionSchema } from "@/lib/validators";
import { getMonthRange, resolveUserTimezone, serializeTransaction } from "@/lib/services/finance";

export const Route = createFileRoute("/api/finance/transactions/")({
  server: {
    handlers: {
      // GET /api/finance/transactions?month=YYYY-MM
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const monthParam = getSearchParams(request).get("month");
        const where: Prisma.FinanceTransactionWhereInput = {};
        if (monthParam) {
          const timeZone = await resolveUserTimezone(
            auth.via === "session" ? auth.userId : undefined,
          );
          const { start, end } = getMonthRange(monthParam, timeZone);
          where.occurredAt = { gte: start, lt: end };
        }

        const transactions = await db.financeTransaction.findMany({
          where,
          orderBy: { occurredAt: "desc" },
          take: 500,
          include: {
            account: { select: { id: true, name: true, type: true, currency: true } },
          },
        });

        return ok({ transactions: transactions.map(serializeTransaction) });
      },

      // POST /api/finance/transactions
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const body = await parseBody(request);
        const parsed = createFinanceTransactionSchema.safeParse(body);
        if (!parsed.success) {
          return bad(parsed.error.issues[0]?.message || "Invalid transaction payload", 400);
        }

        const { occurredAt: rawOccurredAt, accountId, projectId, ...rest } = parsed.data;
        let occurredAt = new Date();
        if (rawOccurredAt) {
          const parsedDate = new Date(rawOccurredAt);
          if (Number.isNaN(parsedDate.getTime())) {
            return bad("Invalid occurredAt date", 400);
          }
          occurredAt = parsedDate;
        }

        const normalizedAccountId = accountId && accountId.trim() ? accountId.trim() : null;
        const normalizedProjectId = projectId && projectId.trim() ? projectId.trim() : null;

        if (normalizedAccountId) {
          const account = await db.financeAccount.findUnique({
            where: { id: normalizedAccountId },
            select: { id: true },
          });
          if (!account) {
            return bad("Finance account not found", 400);
          }
        }

        const transaction = await db.financeTransaction.create({
          data: {
            ...rest,
            occurredAt,
            accountId: normalizedAccountId,
            projectId: normalizedProjectId,
          },
          include: {
            account: { select: { id: true, name: true, type: true, currency: true } },
          },
        });

        return ok({ transaction: serializeTransaction(transaction) });
      },
    },
  },
});
