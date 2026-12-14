import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ok, bad, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { MAX_FINANCE_DECIMAL_AMOUNT, hasLedgerDecimalPrecision } from "@/lib/finance-commitments";
import { buyCoolingOffItem } from "@/lib/services/cooling-off";
import { serializeTransaction } from "@/lib/services/finance";
import { FINANCE_CURRENCY_ENUM } from "@/lib/validators";

const buySchema = z.object({
  itemId: z.string().min(1),
  amount: z
    .number()
    .positive()
    .max(MAX_FINANCE_DECIMAL_AMOUNT)
    .refine(hasLedgerDecimalPrecision, "Amount has at most 2 decimal places")
    .optional(),
  /** The owner's display currency, used when the parked item has none. */
  currency: FINANCE_CURRENCY_ENUM.optional(),
});

export const Route = createFileRoute("/api/finance/cooling-off")({
  server: {
    handlers: {
      // POST /api/finance/cooling-off — buy a parked item: one expense + Item done, atomically
      POST: withApiAuth(async ({ request }) => {
        const parsed = await parseValidatedBody(request, buySchema, "Invalid purchase payload");
        if (!parsed.success) return bad(parsed.error, 400);
        const { itemId, amount, currency } = parsed.data;
        const result = await buyCoolingOffItem(db, {
          itemId,
          amount,
          source: "manual",
          defaultCurrency: currency ?? "VND",
        });
        if (!result.ok) return bad(result.error, result.reason === "not_active" ? 409 : 400);
        return ok({ transaction: serializeTransaction(result.transaction) });
      }),
    },
  },
});
