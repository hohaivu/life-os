import type { FinanceTransaction, PrismaClient } from "@prisma/client";
import { parseItemMetadata } from "@/lib/api";
import { validateTransactionAmount } from "@/lib/ai/finance-transaction-tools";
import type { FinanceMetadata } from "@/types/life-os";

type Db = Pick<PrismaClient, "item" | "financeTransaction" | "$transaction">;

export async function findActiveCoolingOffItem(prisma: Pick<PrismaClient, "item">, itemId: string) {
  const item = await prisma.item.findUnique({ where: { id: itemId } });
  if (!item || item.type !== "finance" || item.status !== "active") return null;
  const meta = parseItemMetadata(item.metadata) as FinanceMetadata | null;
  return meta?.kind === "cooling_off" ? { item, meta } : null;
}

class ItemNoLongerActiveError extends Error {}

export type CoolingOffPurchaseResult =
  | { ok: true; transaction: FinanceTransaction }
  | { ok: false; reason: "not_active" | "needs_amount"; error: string };

/**
 * The one cooling-off purchase, shared by the Finance card and manageCoolingOffCart: writes the
 * expense and moves the Item active -> done in one DB transaction. If the Item is no longer
 * active when it closes (a parallel buy won), the expense rolls back.
 */
export async function buyCoolingOffItem(
  prisma: Db,
  input: {
    itemId: string;
    /** Omit to use the parked price. */
    amount?: number;
    category?: string;
    /** FinanceTransaction.source */
    source: string;
    defaultCurrency: string;
  },
): Promise<CoolingOffPurchaseResult> {
  const notActive = {
    ok: false,
    reason: "not_active",
    error: `${input.itemId} is not an active cooling-off item.`,
  } as const;
  const found = await findActiveCoolingOffItem(prisma, input.itemId);
  if (!found) return notActive;
  const amount = input.amount ?? found.meta.amount;
  if (amount === undefined) {
    return { ok: false, reason: "needs_amount", error: "Send 'amount' or 'amountText' to buy." };
  }
  validateTransactionAmount(amount);

  try {
    const transaction = await prisma.$transaction(async (trx) => {
      const created = await trx.financeTransaction.create({
        data: {
          kind: "expense",
          amount,
          currency: found.meta.currency ?? input.defaultCurrency,
          category: input.category ?? "Mua sắm",
          note: found.item.title,
          occurredAt: new Date(),
          source: input.source,
        },
      });
      const { count } = await trx.item.updateMany({
        where: { id: found.item.id, status: "active" },
        data: {
          status: "done",
          metadata: JSON.stringify({ ...found.meta, transactionId: created.id }),
        },
      });
      if (count !== 1) throw new ItemNoLongerActiveError();
      return created;
    });
    return { ok: true, transaction };
  } catch (err) {
    if (err instanceof ItemNoLongerActiveError) return notActive;
    throw err;
  }
}
