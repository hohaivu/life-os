import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { parseVietnameseAmount } from "@/lib/currency";
import { db } from "@/lib/db";
import { findCanonicalDomainId } from "@/lib/services/life";
import { FINANCE_CURRENCY_ENUM } from "@/lib/validators";
import type { FinanceMetadata } from "@/types/life-os";
import {
  transactionSourceFor,
  validateTransactionAmount,
  type LoggedTransaction,
} from "./finance-transaction-tools";

export const COOLING_OFF_PARKED_MESSAGE =
  "Mình đã cất món này. Nếu ngày mai vẫn cần, bạn mở lại danh sách.";

export interface BuildCoolingOffToolsOptions {
  /** buildManagerTools source: "web", "slack" or "mcp". */
  source: string;
  defaultCurrency: "VND" | "USD";
  loggedTransactions?: LoggedTransaction[];
}

type AmountResult = { amount?: number; error?: string };

/** Same one-of rule as logFinanceTransaction; an unsure amountText yields no amount. */
function resolveAmount(
  args: { amount?: number; amountText?: string },
  currency: string,
): AmountResult {
  if (args.amount !== undefined && args.amountText !== undefined) {
    return { error: "Send at most one of 'amount' or 'amountText'." };
  }
  if (args.amountText === undefined) return { amount: args.amount };
  if (currency !== "VND") return { error: "'amountText' works only for VND; send 'amount'." };
  const parsed = parseVietnameseAmount(args.amountText);
  return parsed.confidence === "confirm" ? {} : { amount: parsed.amount };
}

async function findActiveCoolingOffItem(itemId: string) {
  const item = await db.item.findUnique({ where: { id: itemId } });
  if (!item || item.type !== "finance" || item.status !== "active") return null;
  const meta = parseItemMetadata(item.metadata) as FinanceMetadata | null;
  return meta?.kind === "cooling_off" ? { item, meta } : null;
}

/**
 * Cooling-off cart: park an unplanned purchase as a finance Item (metadata.kind "cooling_off").
 * dueDate stays null, so the scheduler never reminds; classifyFinanceItems ignores the kind,
 * so parked items never change totals.
 */
export function buildCoolingOffTools(opts: BuildCoolingOffToolsOptions) {
  const { source, defaultCurrency, loggedTransactions } = opts;

  return {
    manageCoolingOffCart: tool({
      description:
        "Cooling-off cart ('giỏ hạ nhiệt') for unplanned purchases. 'park' stores the item with a required one-line reason for 24 or 48 hours (no reminders); reply with the returned message verbatim. 'list' shows parked items. 'buy' logs the expense and closes the item. 'drop' archives it.",
      inputSchema: z
        .object({
          action: z.enum(["park", "list", "buy", "drop"]),
          itemId: z.string().min(1).optional().describe("Parked item ID (buy, drop)"),
          title: z.string().trim().min(1).max(120).optional().describe("The thing (park)"),
          reason: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .optional()
            .describe("One-line reason from the owner (required for park)"),
          amount: z.number().positive().optional(),
          amountText: z
            .string()
            .min(1)
            .max(40)
            .optional()
            .describe("Price exactly as typed, e.g. 2tr (VND only)"),
          currency: FINANCE_CURRENCY_ENUM.optional(),
          hours: z
            .union([z.literal(24), z.literal(48)])
            .optional()
            .describe("Park for 24 (default) or 48 h"),
          category: z
            .string()
            .trim()
            .min(1)
            .max(80)
            .optional()
            .describe("Expense category on buy (default Mua sắm)"),
        })
        .superRefine((v, ctx) => {
          const need = (key: "title" | "reason" | "itemId") => {
            if (v[key] === undefined)
              ctx.addIssue({
                code: "custom",
                path: [key],
                message: `'${key}' is required for ${v.action}.`,
              });
          };
          if (v.action === "park") {
            need("title");
            need("reason");
          }
          if (v.action === "buy" || v.action === "drop") need("itemId");
        }),
      execute: async (args) => {
        if (args.action === "park") {
          const currency = args.currency ?? defaultCurrency;
          const { amount, error } = resolveAmount(args, currency);
          if (error) return { parked: false, error };
          if (amount !== undefined) validateTransactionAmount(amount);
          const metadata: FinanceMetadata = {
            kind: "cooling_off",
            reason: args.reason ?? "",
            ...(amount !== undefined ? { amount } : {}),
            currency,
            coolingOffUntil: new Date(Date.now() + (args.hours ?? 24) * 3_600_000).toISOString(),
          };
          const item = await db.item.create({
            data: {
              type: "finance",
              title: args.title ?? "",
              status: "active",
              commitment: "want",
              dueDate: null,
              domainId: await findCanonicalDomainId("finance"),
              metadata: JSON.stringify(metadata),
            },
          });
          return {
            parked: true,
            item: { id: item.id, title: item.title, ...metadata },
            message: COOLING_OFF_PARKED_MESSAGE,
          };
        }

        if (args.action === "list") {
          // shortcut: filters metadata in memory; fine for one owner with few finance Items.
          const items = await db.item.findMany({
            where: { type: "finance", status: "active" },
            orderBy: { createdAt: "desc" },
          });
          const now = Date.now();
          const parked = items.flatMap((item) => {
            const meta = parseItemMetadata(item.metadata) as FinanceMetadata | null;
            if (meta?.kind !== "cooling_off") return [];
            const until = meta.coolingOffUntil ?? null;
            return [
              {
                id: item.id,
                title: item.title,
                reason: meta.reason ?? "",
                amount: meta.amount ?? null,
                currency: meta.currency ?? defaultCurrency,
                coolingOffUntil: until,
                cooling: until !== null && new Date(until).getTime() > now,
              },
            ];
          });
          return { count: parked.length, items: parked };
        }

        const itemId = args.itemId ?? "";
        const found = await findActiveCoolingOffItem(itemId);
        if (!found) {
          return { ok: false, error: `${itemId} is not an active cooling-off item.` };
        }

        if (args.action === "drop") {
          await db.item.update({ where: { id: found.item.id }, data: { status: "archived" } });
          return { ok: true, dropped: true, itemId: found.item.id };
        }

        const currency = found.meta.currency ?? defaultCurrency;
        const resolved = resolveAmount(args, currency);
        if (resolved.error) return { ok: false, bought: false, error: resolved.error };
        const amount = resolved.amount ?? found.meta.amount;
        if (amount === undefined) {
          return { ok: false, bought: false, error: "Send 'amount' or 'amountText' to buy." };
        }
        validateTransactionAmount(amount);
        const tx = await db.$transaction(async (trx) => {
          const created = await trx.financeTransaction.create({
            data: {
              kind: "expense",
              amount,
              currency,
              category: args.category ?? "Mua sắm",
              note: found.item.title,
              occurredAt: new Date(),
              source: transactionSourceFor(source),
            },
          });
          await trx.item.update({
            where: { id: found.item.id },
            data: {
              status: "done",
              metadata: JSON.stringify({ ...found.meta, transactionId: created.id }),
            },
          });
          return created;
        });
        loggedTransactions?.push({
          id: tx.id,
          kind: tx.kind,
          amount: Number(tx.amount),
          currency: tx.currency,
          category: tx.category,
        });
        return {
          ok: true,
          bought: true,
          itemId: found.item.id,
          transaction: { id: tx.id, amount: Number(tx.amount), currency: tx.currency },
        };
      },
    }),
  };
}
