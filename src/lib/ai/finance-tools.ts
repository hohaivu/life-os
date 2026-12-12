import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { db } from "@/lib/db";
import {
  buildInstallmentFields,
  installmentState,
  isInstallmentMeta,
  payInstallment,
  toFinanceNumber,
} from "@/lib/finance-commitments";
import {
  buildSavingsGoalMetadata,
  requireFinanceItem,
  resolveFinanceCurrency,
  serializeInstallmentItem,
  serializeSavingsGoalItem,
  serializeSubscriptionItem,
  type FinanceItemLike,
} from "@/lib/services/finance";
import { findCanonicalDomainId, parseIsoDateInput } from "@/lib/services/life";
import type { FinanceInstallmentItem, FinanceMetadata } from "@/types/life-os";

function withFallbackRow(
  row: {
    id: string;
    title?: string | null;
    startDate?: Date | null;
    dueDate?: Date | null;
  },
  fallback: {
    title: string;
    startDate?: Date | string | null;
    dueDate?: Date | string | null;
  },
): Pick<FinanceItemLike, "id" | "title" | "startDate" | "dueDate"> {
  return {
    id: row.id,
    title: row.title ?? fallback.title,
    startDate: row.startDate !== undefined ? row.startDate : fallback.startDate,
    dueDate: row.dueDate !== undefined ? row.dueDate : fallback.dueDate,
  };
}

function formatGoalResponse(
  item: Pick<FinanceItemLike, "id" | "title">,
  meta: FinanceMetadata,
  defaultCurrency: "VND" | "USD",
) {
  const goal = serializeSavingsGoalItem(item, meta, defaultCurrency);
  const percent = goal.target > 0 ? Math.round((goal.current / goal.target) * 100) : 0;
  return { ...goal, percent };
}

export function buildFinanceTools(opts: { defaultCurrency: "VND" | "USD" }) {
  const { defaultCurrency } = opts;

  return {
    manageSavingsGoal: tool({
      description:
        "Create, contribute to, update, or archive a savings goal ('Mục tiêu tiết kiệm') in Finance. For 'contribute', adds contributeAmount to the goal's current balance and optionally logs a saving FinanceTransaction.",
      inputSchema: z.object({
        action: z.enum(["create", "contribute", "update", "archive"]),
        goalId: z
          .string()
          .min(1)
          .optional()
          .describe("Existing savings goal Item ID (optional if title matches)"),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Goal title (required for create; fallback lookup or rename)"),
        target: z
          .number()
          .positive()
          .optional()
          .describe("Target amount (required for create; optional for update)"),
        current: z
          .number()
          .nonnegative()
          .optional()
          .describe("Current saved amount (optional for create/update)"),
        contributeAmount: z
          .number()
          .positive()
          .optional()
          .describe("Amount to add when action is 'contribute'"),
        recordTransaction: z
          .boolean()
          .optional()
          .describe(
            "When action is 'contribute', also log a 'saving' FinanceTransaction (default true)",
          ),
        currency: z.enum(["VND", "USD"]).optional(),
      }),
      execute: async (args) => {
        if (args.action === "create") {
          if (!args.title || !args.target) {
            throw new Error("Creating a savings goal requires both 'title' and 'target'.");
          }
          const currency = args.currency ?? defaultCurrency;
          const current = args.current ?? 0;
          const financeDomainId = await findCanonicalDomainId("finance");
          const metadata = buildSavingsGoalMetadata({
            target: args.target,
            current,
            currency,
          });
          const item = await db.item.create({
            data: {
              title: args.title,
              type: "finance",
              status: "active",
              domainId: financeDomainId,
              metadata: JSON.stringify(metadata),
            },
          });
          return {
            action: "create",
            goal: formatGoalResponse(
              withFallbackRow(item, { title: args.title }),
              parseItemMetadata(item.metadata) ?? metadata,
              defaultCurrency,
            ),
          };
        }

        const { item: goal, meta } = await requireFinanceItem("goal", {
          id: args.goalId,
          title: args.title,
        });
        const currentGoal = serializeSavingsGoalItem(goal, meta, defaultCurrency);
        const goalCurrency = args.currency ?? currentGoal.currency;

        if (args.action === "archive") {
          await db.item.update({
            where: { id: goal.id },
            data: { status: "archived" },
          });
          return {
            action: "archive",
            archived: true,
            goalId: goal.id,
            title: goal.title,
          };
        }

        if (args.action === "contribute") {
          if (!args.contributeAmount || args.contributeAmount <= 0) {
            throw new Error(
              "Contributing to a savings goal requires a positive 'contributeAmount'.",
            );
          }
          const nextCurrent = currentGoal.current + args.contributeAmount;
          const nextMetadata = buildSavingsGoalMetadata({
            target: currentGoal.target,
            current: nextCurrent,
            currency: goalCurrency,
            existing: meta,
          });
          await db.item.update({
            where: { id: goal.id },
            data: { metadata: JSON.stringify(nextMetadata) },
          });

          let transactionId: string | null = null;
          if (args.recordTransaction !== false) {
            const tx = await db.financeTransaction.create({
              data: {
                kind: "saving",
                amount: args.contributeAmount,
                currency: goalCurrency,
                category: "Tiết kiệm",
                note: `Nạp mục tiêu: ${goal.title}`,
                occurredAt: new Date(),
              },
            });
            transactionId = tx.id;
          }

          return {
            action: "contribute",
            goal: formatGoalResponse(goal, nextMetadata, defaultCurrency),
            transactionId,
          };
        }

        const nextTitle = args.title ?? goal.title;
        const nextTarget = args.target ?? currentGoal.target;
        const nextCurrent = args.current ?? currentGoal.current;
        const nextMetadata = buildSavingsGoalMetadata({
          target: nextTarget,
          current: nextCurrent,
          currency: goalCurrency,
          existing: meta,
        });
        const updated = await db.item.update({
          where: { id: goal.id },
          data: {
            title: nextTitle,
            metadata: JSON.stringify(nextMetadata),
          },
        });
        return {
          action: "update",
          goal: formatGoalResponse(
            withFallbackRow(updated, { title: nextTitle }),
            parseItemMetadata(updated.metadata) ?? nextMetadata,
            defaultCurrency,
          ),
        };
      },
    }),

    manageRecurringExpense: tool({
      description:
        "Create, update, or delete (archive) a recurring expense / subscription ('Chi phí định kỳ') in Finance (daily, weekly, monthly, or yearly) and return its normalized monthly equivalent.",
      inputSchema: z.object({
        action: z.enum(["create", "update", "delete"]),
        subscriptionId: z
          .string()
          .min(1)
          .optional()
          .describe("Existing subscription Item ID (optional if title matches)"),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Subscription name (required for create; fallback lookup or rename)"),
        newTitle: z.string().trim().min(1).max(200).optional().describe("New title on update"),
        category: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe("Category e.g. Hóa đơn, Giải trí, Nhà cửa (defaults to 'Hóa đơn')"),
        amount: z
          .number()
          .positive()
          .optional()
          .describe("Recurring amount per cycle (required for create)"),
        recurringRule: z
          .enum(["daily", "weekly", "monthly", "yearly"])
          .optional()
          .describe("Billing cycle (required for create)"),
        currency: z.enum(["VND", "USD"]).optional(),
        nextDueDate: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Next due date in ISO format (defaults to today)"),
      }),
      execute: async (args) => {
        if (args.action === "create") {
          if (!args.title || args.amount === undefined || !args.recurringRule) {
            throw new Error(
              "Creating a subscription requires 'title', 'amount', and 'recurringRule'.",
            );
          }
          const dueDate = args.nextDueDate
            ? (parseIsoDateInput(args.nextDueDate, "nextDueDate") ?? new Date())
            : new Date();
          const financeDomainId = await findCanonicalDomainId("finance");
          const metadata: FinanceMetadata = {
            kind: "subscription",
            amount: args.amount,
            currency: args.currency ?? defaultCurrency,
            recurring: args.recurringRule,
            category: args.category ?? "Hóa đơn",
          };
          const created = await db.item.create({
            data: {
              type: "finance",
              title: args.title,
              status: "active",
              domainId: financeDomainId,
              dueDate,
              metadata: JSON.stringify(metadata),
            },
          });
          return {
            action: "create",
            subscription: serializeSubscriptionItem(
              withFallbackRow(created, { title: args.title, dueDate }),
              parseItemMetadata(created.metadata) ?? metadata,
              defaultCurrency,
            ),
          };
        }

        const { item: existing, meta: existingMeta } = await requireFinanceItem("subscription", {
          id: args.subscriptionId,
          title: args.title,
        });

        if (args.action === "delete") {
          await db.item.update({
            where: { id: existing.id },
            data: { status: "archived" },
          });
          return {
            action: "delete",
            deleted: true,
            id: existing.id,
            title: existing.title,
          };
        }

        const currentSub = serializeSubscriptionItem(existing, existingMeta, defaultCurrency);
        const nextMetadata: FinanceMetadata = {
          ...existingMeta,
          kind: "subscription",
          amount: args.amount ?? currentSub.amount,
          currency: args.currency ?? currentSub.currency,
          recurring: args.recurringRule ?? (currentSub.recurringRule || "monthly"),
          category: args.category ?? currentSub.category,
        };
        const nextTitle =
          args.newTitle ?? (args.subscriptionId && args.title ? args.title : existing.title);
        const nextDueDate =
          args.nextDueDate !== undefined
            ? parseIsoDateInput(args.nextDueDate, "nextDueDate")
            : undefined;

        const updated = await db.item.update({
          where: { id: existing.id },
          data: {
            title: nextTitle,
            metadata: JSON.stringify(nextMetadata),
            ...(nextDueDate !== undefined ? { dueDate: nextDueDate } : {}),
          },
        });
        return {
          action: "update",
          subscription: serializeSubscriptionItem(
            withFallbackRow(updated, {
              title: nextTitle,
              dueDate: nextDueDate !== undefined ? nextDueDate : existing.dueDate,
            }),
            parseItemMetadata(updated.metadata) ?? nextMetadata,
            defaultCurrency,
          ),
        };
      },
    }),

    manageInstallment: tool({
      description:
        "List, create, update, pay, or archive installment payments ('Trả góp') in Finance. For 'pay', marks one period paid, updates dueDate/status, and optionally logs an expense FinanceTransaction with category 'Trả góp'.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "update", "pay", "archive"]),
        installmentId: z
          .string()
          .min(1)
          .optional()
          .describe("Existing installment Item ID (optional if title matches)"),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Installment title (required for create; fallback lookup or rename)"),
        newTitle: z.string().trim().min(1).max(200).optional().describe("New title on update"),
        provider: z
          .string()
          .trim()
          .max(120)
          .nullable()
          .optional()
          .describe("Lender, bank, or store ('Nơi trả góp'); pass null to clear"),
        total: z
          .number()
          .positive()
          .optional()
          .describe("Total installment amount (required for create)"),
        months: z
          .number()
          .int()
          .min(1)
          .max(360)
          .optional()
          .describe("Installment term in months 1-360 (required for create)"),
        amount: z
          .number()
          .positive()
          .optional()
          .describe("Monthly payment amount (defaults to total / months)"),
        startDate: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("First payment date in ISO format (required for create)"),
        paidCount: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Periods already paid >= 0 (for loans already in progress)"),
        currency: z.enum(["VND", "USD"]).optional(),
        logTransaction: z
          .boolean()
          .optional()
          .describe(
            "When action is 'pay', also log an expense FinanceTransaction with category 'Trả góp' (default true)",
          ),
      }),
      execute: async (args) => {
        if (args.action === "list") {
          const items = await db.item.findMany({
            where: { type: "finance", status: "active" },
            orderBy: { createdAt: "asc" },
          });
          const installments: FinanceInstallmentItem[] = [];
          for (const item of items) {
            const meta = parseItemMetadata(item.metadata);
            if (!meta || !isInstallmentMeta(meta)) continue;
            installments.push(serializeInstallmentItem(item, meta, defaultCurrency));
          }
          return { action: "list", count: installments.length, installments };
        }

        if (args.action === "create") {
          if (
            !args.title ||
            args.total === undefined ||
            args.months === undefined ||
            !args.startDate
          ) {
            throw new Error(
              "Creating an installment requires 'title', 'total', 'months', and 'startDate'.",
            );
          }
          const parsedStart = parseIsoDateInput(args.startDate, "startDate");
          if (!parsedStart) {
            throw new Error("Creating an installment requires a valid 'startDate'.");
          }
          const fields = buildInstallmentFields({
            total: args.total,
            months: args.months,
            amount: args.amount,
            currency: args.currency ?? defaultCurrency,
            paidCount: args.paidCount ?? 0,
            provider: args.provider,
            startDate: parsedStart,
          });
          const financeDomainId = await findCanonicalDomainId("finance");
          const created = await db.item.create({
            data: {
              type: "finance",
              title: args.title,
              status: fields.status,
              domainId: financeDomainId,
              startDate: parsedStart,
              dueDate: fields.dueDate,
              metadata: JSON.stringify(fields.metadata),
            },
          });
          return {
            action: "create",
            installment: serializeInstallmentItem(
              withFallbackRow(created, {
                title: args.title,
                startDate: parsedStart,
                dueDate: fields.dueDate,
              }),
              parseItemMetadata(created.metadata) ?? fields.metadata,
              defaultCurrency,
            ),
          };
        }

        const { item: existing, meta: existingMeta } = await requireFinanceItem("installment", {
          id: args.installmentId,
          title: args.title,
        });

        if (args.action === "archive") {
          await db.item.update({
            where: { id: existing.id },
            data: { status: "archived" },
          });
          return {
            action: "archive",
            archived: true,
            installment: serializeInstallmentItem(existing, existingMeta, defaultCurrency),
          };
        }

        if (args.action === "pay") {
          const payment = payInstallment(existingMeta, existing.startDate);
          const updated = await db.item.update({
            where: { id: existing.id },
            data: {
              metadata: JSON.stringify(payment.metadata),
              dueDate: payment.dueDate,
              status: payment.status,
            },
          });

          let transactionId: string | null = null;
          if (args.logTransaction !== false) {
            const tx = await db.financeTransaction.create({
              data: {
                kind: "expense",
                amount: toFinanceNumber(payment.metadata.amount),
                currency: resolveFinanceCurrency(payment.metadata, defaultCurrency),
                category: "Trả góp",
                note: existing.title,
                occurredAt: new Date(),
              },
            });
            transactionId = tx.id;
          }

          return {
            action: "pay",
            installment: serializeInstallmentItem(
              withFallbackRow(updated, {
                title: existing.title,
                startDate: existing.startDate,
                dueDate: payment.dueDate,
              }),
              parseItemMetadata(updated.metadata) ?? payment.metadata,
              defaultCurrency,
            ),
            transactionId,
          };
        }

        const currentState = installmentState(existingMeta, existing.startDate);
        const nextStartDate =
          args.startDate !== undefined
            ? parseIsoDateInput(args.startDate, "startDate")
            : existing.startDate;
        if (args.startDate !== undefined && !nextStartDate) {
          throw new Error("Invalid date for 'startDate'.");
        }

        const fields = buildInstallmentFields({
          total: args.total ?? currentState.total,
          months: args.months ?? currentState.months,
          amount:
            args.amount ??
            (currentState.monthlyAmount > 0 ? currentState.monthlyAmount : undefined),
          currency: args.currency ?? resolveFinanceCurrency(existingMeta, defaultCurrency),
          paidCount: args.paidCount ?? currentState.paidCount,
          provider: args.provider === undefined ? existingMeta.provider : args.provider,
          startDate: nextStartDate,
          existing: existingMeta,
        });
        const nextTitle =
          args.newTitle ?? (args.installmentId && args.title ? args.title : existing.title);

        const updated = await db.item.update({
          where: { id: existing.id },
          data: {
            title: nextTitle,
            startDate: nextStartDate ?? null,
            dueDate: fields.dueDate,
            status: fields.status,
            metadata: JSON.stringify(fields.metadata),
          },
        });
        return {
          action: "update",
          installment: serializeInstallmentItem(
            withFallbackRow(updated, {
              title: nextTitle,
              startDate: nextStartDate ?? null,
              dueDate: fields.dueDate,
            }),
            parseItemMetadata(updated.metadata) ?? fields.metadata,
            defaultCurrency,
          ),
        };
      },
    }),
  };
}
