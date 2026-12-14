import type { FinanceTransaction, Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { parseVietnameseAmount } from "@/lib/currency";
import { db } from "@/lib/db";
import {
  findFinanceTransactionsOutputSchema,
  logFinanceTransactionOutputSchema,
  manageFinanceTransactionOutputSchema,
} from "@/lib/ai/output-schemas/finance";
import {
  MAX_FINANCE_DECIMAL_AMOUNT,
  budgetBalance,
  sumExpenseByCategory,
  hasLedgerDecimalPrecision,
  normalizeFinanceCategory,
  parseStrictIsoDate,
} from "@/lib/finance-commitments";
import { findSafeToSpendAnchor, resolveBillSplitRepayment } from "@/lib/finance-safe-to-spend";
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

export type LoggedTransaction = ReturnType<typeof serializeToolTransaction>;

export interface BuildFinanceTransactionToolsOptions {
  defaultCurrency: "VND" | "USD";
  timezone: string;
  /** buildManagerTools source: "web", "slack" or "mcp". */
  source: string;
  /** Collects every transaction the finance tools create in this run (Slack undo). */
  loggedTransactions?: LoggedTransaction[];
}

/** Map the tool caller to FinanceTransaction.source. */
export function transactionSourceFor(toolSource: string): string {
  return toolSource === "slack" || toolSource === "mcp" ? toolSource : "chat";
}

export function serializeToolTransaction(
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
 * The one amount rule for finance tools: at most one of `amount` / `amountText`, `amountText`
 * is VND-only, an unsure parse needs confirmation, and any amount fits the transaction range.
 */
export function resolveAmountArgs(
  args: { amount?: number; amountText?: string },
  currency: string,
):
  | { amount: number | undefined }
  | { error: string }
  | { needsConfirmation: true; suggestedAmount: number | null } {
  if (args.amount !== undefined && args.amountText !== undefined) {
    return { error: "Send only one of 'amount' or 'amountText'." };
  }
  let amount = args.amount;
  if (args.amountText !== undefined) {
    // shortcut: parser is VND-only; the model passes a numeric amount for other currencies.
    if (currency !== "VND") return { error: "'amountText' works only for VND; send 'amount'." };
    const parsed = parseVietnameseAmount(args.amountText);
    if (parsed.confidence === "confirm") {
      return { needsConfirmation: true, suggestedAmount: parsed.amount };
    }
    amount = parsed.amount;
  }
  if (amount !== undefined) validateTransactionAmount(amount);
  return { amount };
}

export function validateTransactionAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_FINANCE_DECIMAL_AMOUNT) {
    throw new Error(
      `Transaction 'amount' must be a positive number up to ${MAX_FINANCE_DECIMAL_AMOUNT}.`,
    );
  }
  if (!hasLedgerDecimalPrecision(amount)) {
    throw new Error("Transaction 'amount' must have at most 2 decimal places.");
  }
}

/**
 * Build AI/MCP tools for creating, updating, and deleting ordinary FinanceTransaction rows.
 */
export function buildFinanceTransactionTools(opts: BuildFinanceTransactionToolsOptions) {
  const { defaultCurrency, timezone, source, loggedTransactions } = opts;

  return {
    logFinanceTransaction: tool({
      description:
        "Directly log an expense, income, saving, or transfer transaction in VND or USD (including optional recurringRule) and return remaining monthly budget for that category. For a shared bill, ask once 'Bạn trả phần mình hay ứng cả bàn?' first: if paying only your share, log your share; if fronting the whole table, log the full amount with note 'ứng cả bàn'. When friends repay later, prefer manageFinanceTransaction with action 'repay' (repayments arriving after balanceAsOf for bills dated at or before balanceAsOf count as income; repayments for bills dated after balanceAsOf lower the original expense without creating income).",
      inputSchema: z.object({
        kind: LOG_FINANCE_TRANSACTION_KIND_ENUM,
        amount: z
          .number()
          .positive()
          .optional()
          .describe("A computed number, e.g. one person's share. Send this or amountText."),
        amountText: z
          .string()
          .min(1)
          .max(40)
          .optional()
          .describe(
            "The amount exactly as the owner typed it, e.g. 45k, 1tr2 (VND only). Send this or amount.",
          ),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        category: z.string().min(1).max(80),
        note: z.string().max(500).optional(),
        occurredAt: z.string().optional(),
        accountId: z.string().optional(),
        projectId: z.string().optional(),
        recurringRule: FINANCE_RECURRING_RULE_ENUM.optional(),
      }),
      outputSchema: logFinanceTransactionOutputSchema,
      execute: async (args): Promise<z.infer<typeof logFinanceTransactionOutputSchema>> => {
        const currency = args.currency ?? defaultCurrency;
        const resolved = resolveAmountArgs(args, currency);
        if ("needsConfirmation" in resolved) {
          return { logged: false, ...resolved, amountText: args.amountText };
        }
        if ("error" in resolved) return { logged: false, error: resolved.error };
        const amount = resolved.amount;
        if (amount === undefined) {
          return { logged: false, error: "Send one of 'amount' or 'amountText'." };
        }
        const category = args.category.trim();
        const occurredAt = args.occurredAt ? new Date(args.occurredAt) : new Date();
        const safeDate = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

        const tx = await db.financeTransaction.create({
          data: {
            kind: args.kind,
            amount,
            currency,
            category,
            note: args.note ?? null,
            occurredAt: safeDate,
            accountId: args.accountId ?? null,
            projectId: args.projectId ?? null,
            recurringRule: args.recurringRule ?? null,
            source: transactionSourceFor(source),
          },
        });
        loggedTransactions?.push(serializeToolTransaction(tx));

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
            select: { kind: true, amount: true, category: true },
          }),
        ]);

        const budget =
          monthBudgets.find((b) => b.category === category) ??
          monthBudgets.find((b) => normalizeFinanceCategory(b.category) === normalizedCategory) ??
          null;
        const spentByCategory = sumExpenseByCategory(monthExpenses);
        const balance = budget ? budgetBalance(budget, spentByCategory) : null;

        return {
          logged: true,
          transaction: serializeToolTransaction(tx),
          budgetSummary: {
            month: monthKey,
            category: budget ? budget.category : category,
            envelopeType: budget ? budget.envelopeType : null,
            limitAmount: balance?.limitAmount ?? null,
            carryoverAmount: balance?.carryoverAmount ?? null,
            available: balance?.available ?? null,
            spentThisMonth: spentByCategory.get(normalizedCategory) ?? 0,
            remaining: balance?.remaining ?? null,
            currency: budget ? budget.currency : currency,
          },
        };
      },
    }),

    findFinanceTransactions: tool({
      description:
        "Read-only search over recent finance transactions (newest first) by keyword on note/category, kind, and lookback days (default 30, max 90). Useful for locating a fronted bill ('ứng cả bàn') before recording a repayment with manageFinanceTransaction (action 'repay').",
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
      outputSchema: findFinanceTransactionsOutputSchema,
      execute: async (args): Promise<z.infer<typeof findFinanceTransactionsOutputSchema>> => {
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
        "Update, delete, or record a bill-split repayment for one logged finance transaction (expense, income, saving, transfer), including legacy recurring expense rows. For a fronted bill ('ứng cả bàn'), use action 'repay' with transactionId and repaid amount: if the original bill is dated at or before the latest account balance update (balanceAsOf) and the repayment arrives after balanceAsOf, it logs a new 'income' transaction so Safe-to-Spend counts the incoming money while keeping the pre-anchor expense unchanged; if the bill is dated after balanceAsOf (or no anchor applies), it lowers the original expense's amount with no 'income' row and no double count. Use manageRecurringExpense for subscriptions.",
      inputSchema: z.object({
        action: z.enum(["update", "delete", "repay"]),
        transactionId: z
          .string()
          .min(1)
          .describe(
            "FinanceTransaction ID to update, delete, or record a bill-split repayment against",
          ),
        kind: FINANCE_TRANSACTION_KIND_ENUM.optional(),
        amount: z
          .number()
          .positive()
          .optional()
          .describe("New transaction amount for 'update', or repaid amount for 'repay'"),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        category: updateFinanceTransactionSchema.shape.category,
        note: z
          .string()
          .trim()
          .max(500)
          .nullable()
          .optional()
          .describe("Transaction note (max 500 chars; pass null to clear)"),
        occurredAt: z
          .string()
          .optional()
          .describe(
            "ISO date/datetime string (new timestamp for 'update', or repayment arrival timestamp for 'repay', defaulting to now)",
          ),
        recurringRule: FINANCE_RECURRING_RULE_ENUM.nullable()
          .optional()
          .describe(
            "Recurring rule (one-time, daily, weekly, monthly, yearly; pass null to clear)",
          ),
      }),
      outputSchema: manageFinanceTransactionOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageFinanceTransactionOutputSchema>> => {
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

        if (args.action === "repay") {
          if (existing.kind !== "expense") {
            throw new Error("Bill-split repayment only applies to an expense transaction.");
          }
          if (args.amount === undefined) {
            throw new Error("Recording a repayment requires 'amount'.");
          }
          validateTransactionAmount(args.amount);

          const originalAmount = Number(existing.amount);
          if (args.amount > originalAmount) {
            throw new Error("Repaid amount cannot exceed the original expense amount.");
          }

          let repaymentOccurredAt = new Date();
          if (args.occurredAt !== undefined) {
            const parsedDate = parseStrictIsoDate(args.occurredAt);
            if (!parsedDate) {
              throw new Error("Invalid occurredAt date");
            }
            repaymentOccurredAt = parsedDate;
          }

          const accounts = await db.financeAccount.findMany({
            select: { type: true, balance: true, currency: true, balanceAsOf: true },
          });
          const anchor = findSafeToSpendAnchor(accounts, existing.currency);
          const plan = resolveBillSplitRepayment({
            billAmount: originalAmount,
            repaidAmount: args.amount,
            billOccurredAt: existing.occurredAt,
            repaymentOccurredAt,
            anchor,
          });

          if (plan.mode === "income") {
            const defaultNote = (
              existing.note ? `Hoàn tiền chia bill: ${existing.note}` : "Hoàn tiền chia bill"
            ).slice(0, 500);
            const repaymentNote = args.note === undefined ? defaultNote : args.note;
            const created = await db.financeTransaction.create({
              data: {
                kind: "income",
                amount: plan.repaidAmount,
                currency: existing.currency,
                category: args.category ?? existing.category,
                note: repaymentNote,
                occurredAt: repaymentOccurredAt,
                accountId: null,
                projectId: existing.projectId ?? null,
                recurringRule: null,
              },
            });

            return {
              action: "repay" as const,
              mode: "income" as const,
              anchor: anchor ? anchor.toISOString() : null,
              repaidAmount: plan.repaidAmount,
              originalTransaction: serializeToolTransaction(existing),
              transaction: serializeToolTransaction(created),
            };
          }

          if (plan.nextExpenseAmount === null || plan.nextExpenseAmount <= 0) {
            throw new Error(
              "Repaid amount must be less than the original expense amount (never lower below your own share; delete the expense only if your share was 0).",
            );
          }

          const updated = await db.financeTransaction.update({
            where: { id: existing.id },
            data: {
              amount: plan.nextExpenseAmount,
              ...(args.note !== undefined ? { note: args.note } : {}),
              ...(args.category !== undefined ? { category: args.category } : {}),
            },
          });

          return {
            action: "repay" as const,
            mode: "lower_expense" as const,
            anchor: anchor ? anchor.toISOString() : null,
            repaidAmount: plan.repaidAmount,
            transaction: serializeToolTransaction(updated),
          };
        }

        const data: Prisma.FinanceTransactionUncheckedUpdateInput = {};
        if (args.kind !== undefined) data.kind = args.kind;
        if (args.amount !== undefined) {
          validateTransactionAmount(args.amount);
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
