import type { FinanceTransaction, Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  MAX_FINANCE_DECIMAL_AMOUNT,
  hasLedgerDecimalPrecision,
  parseStrictIsoDate,
} from "@/lib/finance-commitments";
import { createFinanceTransactionSchema, updateFinanceTransactionSchema } from "@/lib/validators";
import { formatMonthKeyInTimezone } from "./timezone";

export interface BuildFinanceTransactionToolsOptions {
  defaultCurrency: "VND" | "USD";
  timezone: string;
}

function serializeToolTransaction(
  tx: Pick<
    FinanceTransaction,
    "id" | "kind" | "amount" | "currency" | "category" | "note" | "recurringRule" | "occurredAt"
  >,
) {
  return {
    id: tx.id,
    kind: tx.kind,
    amount: Number(tx.amount),
    currency: tx.currency,
    category: tx.category,
    note: tx.note,
    recurringRule: tx.recurringRule,
    occurredAt: tx.occurredAt.toISOString(),
  };
}

/**
 * Build AI/MCP tools for creating, updating, and deleting ordinary FinanceTransaction rows.
 */
export function buildFinanceTransactionTools(opts: BuildFinanceTransactionToolsOptions) {
  const { defaultCurrency, timezone } = opts;

  return {
    logFinanceTransaction: tool({
      description:
        "Directly log an expense, income, saving, or transfer transaction in VND or USD (including optional recurringRule) and return remaining monthly budget for that category.",
      inputSchema: z.object({
        kind: z.enum(["expense", "income", "saving", "transfer"]),
        amount: z.number().positive(),
        currency: z.enum(["VND", "USD"]).optional(),
        category: z.string().min(1).max(80),
        note: z.string().max(500).optional(),
        occurredAt: z.string().optional(),
        accountId: z.string().optional(),
        projectId: z.string().optional(),
        recurringRule: z.enum(["one-time", "daily", "weekly", "monthly", "yearly"]).optional(),
      }),
      execute: async (args) => {
        const currency = args.currency ?? defaultCurrency;
        const occurredAt = args.occurredAt ? new Date(args.occurredAt) : new Date();
        const safeDate = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

        const tx = await db.financeTransaction.create({
          data: {
            kind: args.kind,
            amount: args.amount,
            currency,
            category: args.category.trim(),
            note: args.note ?? null,
            occurredAt: safeDate,
            accountId: args.accountId ?? null,
            projectId: args.projectId ?? null,
            recurringRule: args.recurringRule ?? null,
          },
        });

        const monthKey = formatMonthKeyInTimezone(safeDate, timezone);
        const monthStart = new Date(`${monthKey}-01T00:00:00.000Z`);
        const [budget, spentAgg] = await Promise.all([
          db.financeBudget.findUnique({
            where: { month_category: { month: monthKey, category: args.category.trim() } },
          }),
          db.financeTransaction.aggregate({
            where: {
              kind: "expense",
              category: args.category.trim(),
              occurredAt: { gte: monthStart },
            },
            _sum: { amount: true },
          }),
        ]);

        const spentThisMonth = Number(spentAgg._sum.amount ?? 0);
        const budgetLimit = budget ? Number(budget.limitAmount) : null;

        return {
          logged: true,
          transaction: serializeToolTransaction(tx),
          budgetSummary: budget
            ? {
                month: monthKey,
                category: budget.category,
                limitAmount: budgetLimit,
                spentThisMonth,
                remaining: (budgetLimit ?? 0) - spentThisMonth,
                currency: budget.currency,
              }
            : {
                month: monthKey,
                category: args.category.trim(),
                limitAmount: null,
                spentThisMonth,
                remaining: null,
                currency,
              },
        };
      },
    }),

    manageFinanceTransaction: tool({
      description:
        "Update or delete one logged finance transaction (expense, income, saving, transfer), including legacy recurring expense rows. Use manageRecurringExpense for subscriptions.",
      inputSchema: z.object({
        action: z.enum(["update", "delete"]),
        transactionId: z.string().min(1).describe("FinanceTransaction ID to update or delete"),
        kind: updateFinanceTransactionSchema.shape.kind,
        amount: z.number().positive().optional(),
        currency: createFinanceTransactionSchema.shape.currency.unwrap().optional(),
        category: updateFinanceTransactionSchema.shape.category,
        note: createFinanceTransactionSchema.shape.note
          .unwrap()
          .nullable()
          .optional()
          .describe("Transaction note (max 500 chars; pass null to clear)"),
        occurredAt: createFinanceTransactionSchema.shape.occurredAt.describe(
          "ISO date/datetime string",
        ),
        recurringRule: createFinanceTransactionSchema.shape.recurringRule
          .unwrap()
          .nullable()
          .optional()
          .describe(
            "Recurring rule (one-time, daily, weekly, monthly, yearly; pass null to clear)",
          ),
      }),
      execute: async (args) => {
        const existing = await db.financeTransaction.findUnique({
          where: { id: args.transactionId },
        });
        if (!existing) {
          throw new Error("Transaction not found.");
        }

        if (args.action === "delete") {
          await db.financeTransaction.delete({ where: { id: existing.id } });
          return {
            action: "delete" as const,
            deleted: true,
            id: existing.id,
            kind: existing.kind,
            amount: Number(existing.amount),
            category: existing.category,
            note: existing.note,
            occurredAt: existing.occurredAt.toISOString(),
          };
        }

        const data: Prisma.FinanceTransactionUncheckedUpdateInput = {};
        if (args.kind !== undefined) data.kind = args.kind;
        if (args.amount !== undefined) {
          if (
            !Number.isFinite(args.amount) ||
            args.amount <= 0 ||
            args.amount > MAX_FINANCE_DECIMAL_AMOUNT
          ) {
            throw new Error(
              `Transaction 'amount' must be a positive number up to ${MAX_FINANCE_DECIMAL_AMOUNT}.`,
            );
          }
          if (!hasLedgerDecimalPrecision(args.amount)) {
            throw new Error("Transaction 'amount' must have at most 2 decimal places.");
          }
          data.amount = args.amount;
        }
        if (args.currency !== undefined) data.currency = args.currency;
        if (args.category !== undefined) data.category = args.category;
        if (args.note !== undefined) data.note = args.note;
        if (args.recurringRule !== undefined) data.recurringRule = args.recurringRule;
        if (args.occurredAt !== undefined) {
          const parsedDate = parseStrictIsoDate(args.occurredAt);
          if (!parsedDate) {
            throw new Error("Invalid occurredAt date");
          }
          data.occurredAt = parsedDate;
        }

        const updated = await db.financeTransaction.update({
          where: { id: existing.id },
          data,
        });

        return {
          action: "update" as const,
          transaction: serializeToolTransaction(updated),
        };
      },
    }),
  };
}
