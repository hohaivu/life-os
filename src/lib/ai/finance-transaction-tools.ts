import type { FinanceTransaction, Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  MAX_FINANCE_DECIMAL_AMOUNT,
  hasLedgerDecimalPrecision,
  normalizeFinanceCategory,
  parseStrictIsoDate,
  roundCurrency,
} from "@/lib/finance-commitments";
import {
  FINANCE_CURRENCY_ENUM,
  FINANCE_RECURRING_RULE_ENUM,
  FINANCE_TRANSACTION_KIND_ENUM,
  financeTransactionKindEnum,
  updateFinanceTransactionSchema,
} from "@/lib/validators";
import { formatMonthKeyInTimezone, getMonthBoundsInTimezone } from "./timezone";

const LOG_FINANCE_TRANSACTION_KIND_ENUM = financeTransactionKindEnum([
  "expense",
  "income",
  "saving",
  "transfer",
]);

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
        "Directly log an expense, income, saving, or transfer transaction in VND or USD (including optional recurringRule) and return remaining monthly budget for that category. For a shared bill, ask once 'Bạn trả phần mình hay ứng cả bàn?' first: if paying only your share, log your share; if fronting the whole table, log the full amount with note 'ứng cả bàn'.",
      inputSchema: z.object({
        kind: LOG_FINANCE_TRANSACTION_KIND_ENUM,
        amount: z.number().positive(),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        category: z.string().min(1).max(80),
        note: z.string().max(500).optional(),
        occurredAt: z.string().optional(),
        accountId: z.string().optional(),
        projectId: z.string().optional(),
        recurringRule: FINANCE_RECURRING_RULE_ENUM.optional(),
      }),
      execute: async (args) => {
        const currency = args.currency ?? defaultCurrency;
        const category = args.category.trim();
        const occurredAt = args.occurredAt ? new Date(args.occurredAt) : new Date();
        const safeDate = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

        const tx = await db.financeTransaction.create({
          data: {
            kind: args.kind,
            amount: args.amount,
            currency,
            category,
            note: args.note ?? null,
            occurredAt: safeDate,
            accountId: args.accountId ?? null,
            projectId: args.projectId ?? null,
            recurringRule: args.recurringRule ?? null,
          },
        });

        const normalizedCategory = normalizeFinanceCategory(category);
        const monthKey = formatMonthKeyInTimezone(safeDate, timezone);
        const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone(monthKey, timezone);
        const [monthBudgets, monthExpenses] = await Promise.all([
          db.financeBudget.findMany({
            where: { month: monthKey },
            orderBy: { category: "asc" },
          }),
          db.financeTransaction.findMany({
            where: {
              kind: "expense",
              occurredAt: { gte: monthStart, lt: monthEnd },
            },
            select: { amount: true, category: true },
          }),
        ]);

        const budget =
          monthBudgets.find((b) => b.category === category) ??
          monthBudgets.find((b) => normalizeFinanceCategory(b.category) === normalizedCategory) ??
          null;
        const spentThisMonth = roundCurrency(
          monthExpenses.reduce(
            (sum, row) =>
              normalizeFinanceCategory(row.category) === normalizedCategory
                ? sum + Number(row.amount)
                : sum,
            0,
          ),
        );
        const budgetLimit = budget ? Number(budget.limitAmount) : null;

        return {
          logged: true,
          transaction: serializeToolTransaction(tx),
          budgetSummary: {
            month: monthKey,
            category: budget ? budget.category : category,
            limitAmount: budgetLimit,
            spentThisMonth,
            remaining: budgetLimit !== null ? roundCurrency(budgetLimit - spentThisMonth) : null,
            currency: budget ? budget.currency : currency,
          },
        };
      },
    }),

    findFinanceTransactions: tool({
      description:
        "Read-only search over recent finance transactions (newest first) by keyword on note/category, kind, and lookback days (default 30, max 90). Useful for locating a fronted bill ('ứng cả bàn') before adjusting it on repayment.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe("Case-insensitive keyword to match in note or category"),
        kind: FINANCE_TRANSACTION_KIND_ENUM.optional(),
        sinceDays: z
          .number()
          .int()
          .min(1)
          .max(90)
          .optional()
          .describe("Lookback days (1-90, default 30)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Maximum rows to return (1-20, default 10)"),
      }),
      execute: async (args) => {
        const sinceDays = Math.min(90, Math.max(1, args.sinceDays ?? 30));
        const limit = Math.min(20, Math.max(1, args.limit ?? 10));
        const sinceDate = new Date(Date.now() - sinceDays * 86_400_000);
        const trimmedQuery = args.query?.trim();

        const where: Prisma.FinanceTransactionWhereInput = {
          occurredAt: { gte: sinceDate },
          ...(args.kind ? { kind: args.kind } : {}),
          ...(trimmedQuery
            ? {
                OR: [
                  { note: { contains: trimmedQuery, mode: "insensitive" } },
                  { category: { contains: trimmedQuery, mode: "insensitive" } },
                ],
              }
            : {}),
        };

        const rows = await db.financeTransaction.findMany({
          where,
          orderBy: { occurredAt: "desc" },
          take: limit,
          select: {
            id: true,
            kind: true,
            amount: true,
            currency: true,
            category: true,
            note: true,
            occurredAt: true,
          },
        });

        return {
          count: rows.length,
          transactions: rows.map((tx) => ({
            id: tx.id,
            kind: tx.kind,
            amount: Number(tx.amount),
            currency: tx.currency,
            category: tx.category,
            note: tx.note,
            occurredAt: tx.occurredAt.toISOString(),
          })),
        };
      },
    }),

    manageFinanceTransaction: tool({
      description:
        "Update or delete one logged finance transaction (expense, income, saving, transfer), including legacy recurring expense rows. When friends pay back a fronted bill ('ứng cả bàn'), use action 'update' to lower that expense's amount by the repaid sum (never below the user's own share; never create income for it). Use manageRecurringExpense for subscriptions.",
      inputSchema: z.object({
        action: z.enum(["update", "delete"]),
        transactionId: z.string().min(1).describe("FinanceTransaction ID to update or delete"),
        kind: FINANCE_TRANSACTION_KIND_ENUM.optional(),
        amount: z.number().positive().optional(),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        category: updateFinanceTransactionSchema.shape.category,
        note: z
          .string()
          .trim()
          .max(500)
          .nullable()
          .optional()
          .describe("Transaction note (max 500 chars; pass null to clear)"),
        occurredAt: z.string().optional().describe("ISO date/datetime string"),
        recurringRule: FINANCE_RECURRING_RULE_ENUM.nullable()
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
