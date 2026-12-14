import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { db } from "@/lib/db";
import {
  manageInstallmentOutputSchema,
  manageRecurringExpenseOutputSchema,
  manageSavingsGoalOutputSchema,
} from "@/lib/ai/output-schemas/finance";
import {
  INSTALLMENT_AMOUNT_PRECISION_ERROR,
  buildInstallmentFields,
  hasLedgerDecimalPrecision,
  installmentState,
  parseDateInputToIso,
  resolveFinanceCurrency,
} from "@/lib/finance-commitments";
import {
  buildSavingsGoalMetadata,
  findFinanceItem,
  findMatchingFinanceItemsByTitle,
  listActiveCommitments,
  requireFinanceItem,
  serializeInstallmentItem,
  serializeSavingsGoalItem,
  serializeSubscriptionItem,
  type FinanceItemLike,
} from "@/lib/services/finance";
import { payInstallmentItem } from "@/lib/services/finance-installments";
import { findCanonicalDomainId } from "@/lib/services/life";
import {
  FINANCE_CURRENCY_ENUM,
  SUBSCRIPTION_RECURRING_RULE_ENUM,
  SUBSCRIPTION_RECURRING_RULES,
} from "@/lib/validators";
import type { FinanceMetadata } from "@/types/life-os";

const optionalId = (desc: string) => z.string().min(1).optional().describe(desc);
const optionalTitle = (desc: string) => z.string().trim().min(1).max(200).optional().describe(desc);
const optionalPositive = (desc: string) => z.number().positive().optional().describe(desc);
const optionalDateString = (desc: string) => z.string().trim().min(1).optional().describe(desc);

function requireSavedMetadata(metadata: string | null): FinanceMetadata {
  const parsed = parseItemMetadata(metadata);
  if (!parsed) {
    throw new Error("Saved finance item metadata is invalid.");
  }
  return parsed;
}

function parseBillingDateInput(
  value: string | null | undefined,
  fieldName: string,
): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === "") return null;
  const iso = parseDateInputToIso(value);
  if (!iso) {
    throw new Error(`Invalid date for '${fieldName}': ${value}`);
  }
  return new Date(iso);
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
        goalId: optionalId("Existing savings goal Item ID (optional if title matches)"),
        title: optionalTitle("Goal title (required for create; fallback lookup or rename)"),
        target: optionalPositive("Target amount (required for create; optional for update)"),
        current: z
          .number()
          .nonnegative()
          .optional()
          .describe("Current saved amount (optional for create/update)"),
        contributeAmount: optionalPositive("Amount to add when action is 'contribute'"),
        recordTransaction: z
          .boolean()
          .optional()
          .describe(
            "When action is 'contribute', also log a 'saving' FinanceTransaction (default true)",
          ),
        currency: FINANCE_CURRENCY_ENUM.optional(),
      }),
      outputSchema: manageSavingsGoalOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageSavingsGoalOutputSchema>> => {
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
            goal: formatGoalResponse(item, requireSavedMetadata(item.metadata), defaultCurrency),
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
          const updated = await db.item.update({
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
            goal: formatGoalResponse(
              updated,
              requireSavedMetadata(updated.metadata),
              defaultCurrency,
            ),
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
            updated,
            requireSavedMetadata(updated.metadata),
            defaultCurrency,
          ),
        };
      },
    }),

    manageRecurringExpense: tool({
      description:
        "List, create, update, or delete (archive) a recurring expense / subscription ('Chi phí định kỳ') in Finance (daily, weekly, monthly, or yearly) and return its normalized monthly equivalent.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "update", "delete"]),
        subscriptionId: optionalId("Existing subscription Item ID (optional if title matches)"),
        transactionId: optionalId("Deprecated alias of subscriptionId"),
        title: optionalTitle("Subscription name (required for create; fallback lookup or rename)"),
        newTitle: optionalTitle("New title on update"),
        category: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe("Category e.g. Hóa đơn, Giải trí, Nhà cửa (defaults to 'Hóa đơn')"),
        amount: optionalPositive("Recurring amount per cycle (required for create)"),
        recurringRule: SUBSCRIPTION_RECURRING_RULE_ENUM.optional().describe(
          "Billing cycle (required for create)",
        ),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        nextDueDate: optionalDateString(
          "Next billing date (ISO). Its day of month is the billing day, e.g. 2026-12-28 bills on the 28th. Defaults to now.",
        ),
        occurredAt: optionalDateString("Alias of nextDueDate"),
      }),
      outputSchema: manageRecurringExpenseOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageRecurringExpenseOutputSchema>> => {
        if (args.action === "list") {
          const { subscriptions } = await listActiveCommitments(defaultCurrency);
          return { action: "list", count: subscriptions.length, subscriptions };
        }

        const id = args.subscriptionId ?? args.transactionId;
        const dueInput = args.nextDueDate ?? args.occurredAt;
        const dueField = args.nextDueDate !== undefined ? "nextDueDate" : "occurredAt";

        if (args.action === "create") {
          if (!args.title || args.amount === undefined || !args.recurringRule) {
            throw new Error(
              "Creating a subscription requires 'title', 'amount', and 'recurringRule'.",
            );
          }
          const title = args.title;
          const dueDate = parseBillingDateInput(dueInput, dueField) ?? new Date();
          const [financeDomainId, existingSubs, legacyTxs] = await Promise.all([
            findCanonicalDomainId("finance"),
            findMatchingFinanceItemsByTitle("subscription", title),
            db.financeTransaction.findMany({
              where: {
                kind: "expense",
                recurringRule: { in: [...SUBSCRIPTION_RECURRING_RULES] },
                note: { equals: title, mode: "insensitive" },
              },
              select: { id: true, note: true },
              take: 5,
            }),
          ]);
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
              title,
              status: "active",
              domainId: financeDomainId,
              dueDate,
              metadata: JSON.stringify(metadata),
            },
          });
          const duplicates: Array<{
            id: string;
            title: string;
            source: "subscription" | "legacyTransaction";
          }> = [
            ...existingSubs.map((m) => ({
              id: m.item.id,
              title: m.item.title,
              source: "subscription" as const,
            })),
            ...legacyTxs.map((tx) => ({
              id: tx.id,
              title: tx.note ?? title,
              source: "legacyTransaction" as const,
            })),
          ];
          return {
            action: "create",
            subscription: serializeSubscriptionItem(
              created,
              requireSavedMetadata(created.metadata),
              defaultCurrency,
            ),
            ...(duplicates.length > 0
              ? {
                  warning: `Same-title recurring items already exist: ${duplicates
                    .map((d) => `${d.title} (${d.source}:${d.id})`)
                    .join(", ")}.`,
                  duplicates,
                }
              : {}),
          };
        }

        const found = await findFinanceItem("subscription", {
          id,
          title: args.title,
        });
        if (!found) {
          if (id) {
            const tx = await db.financeTransaction.findUnique({
              where: { id },
              select: { id: true },
            });
            if (tx) {
              throw new Error(
                `${id} is a finance transaction, not a subscription. Use manageFinanceTransaction to update or delete it; use manageRecurringExpense list to see subscriptions.`,
              );
            }
          }
          throw new Error("Subscription not found.");
        }
        const { item: existing, meta: existingMeta } = found;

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
        const nextTitle = args.newTitle ?? (id && args.title ? args.title : existing.title);
        const nextDueDate = parseBillingDateInput(dueInput, dueField);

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
            updated,
            requireSavedMetadata(updated.metadata),
            defaultCurrency,
          ),
        };
      },
    }),

    manageInstallment: tool({
      description:
        "List, create, update, pay, or archive installment or BNPL (Mua trước trả sau, e.g. SPayLater, Kredivo, Home PayLater) payments ('Trả góp') in Finance. Log a BNPL purchase ONLY as an installment, never as a full expense too. Always state 'N kỳ × X = tổng' plus the fee when fee > 0. For 'pay', marks one period paid, updates dueDate/status, and optionally logs an expense FinanceTransaction with category 'Trả góp'.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "update", "pay", "archive"]),
        installmentId: optionalId("Existing installment Item ID (optional if title matches)"),
        title: optionalTitle("Installment title (required for create; fallback lookup or rename)"),
        newTitle: optionalTitle("New title on update"),
        provider: z
          .string()
          .trim()
          .max(120)
          .nullable()
          .optional()
          .describe("Lender, bank, or store ('Nơi trả góp'); pass null to clear"),
        total: optionalPositive("Total installment amount (required for create)"),
        months: z
          .number()
          .int()
          .min(1)
          .max(360)
          .optional()
          .describe("Installment term in months 1-360 (required for create)"),
        amount: optionalPositive("Monthly payment amount (defaults to total / months)"),
        startDate: optionalDateString("First payment date in ISO format (required for create)"),
        paidCount: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Periods already paid >= 0 (for loans already in progress)"),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        logTransaction: z
          .boolean()
          .optional()
          .describe(
            "When action is 'pay', also log an expense FinanceTransaction with category 'Trả góp' (default true)",
          ),
      }),
      outputSchema: manageInstallmentOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageInstallmentOutputSchema>> => {
        if (args.action === "list") {
          const { installments } = await listActiveCommitments(defaultCurrency);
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
          if (args.amount !== undefined && !hasLedgerDecimalPrecision(args.amount)) {
            throw new Error(INSTALLMENT_AMOUNT_PRECISION_ERROR);
          }
          const parsedStartIso = parseDateInputToIso(args.startDate);
          if (!parsedStartIso) {
            throw new Error("Creating an installment requires a valid 'startDate'.");
          }
          const parsedStart = new Date(parsedStartIso);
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
              created,
              requireSavedMetadata(created.metadata),
              defaultCurrency,
            ),
          };
        }

        if (args.action === "pay") {
          const result = await payInstallmentItem({
            id: args.installmentId,
            title: args.title,
            logTransaction: args.logTransaction,
            defaultCurrency,
          });
          return {
            action: "pay",
            installment: result.installment,
            transactionId: result.transactionId,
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

        const currentState = installmentState(existingMeta, existing.startDate);
        let nextStartDate = existing.startDate;
        if (args.startDate !== undefined) {
          const parsedStartIso = parseDateInputToIso(args.startDate);
          if (!parsedStartIso) {
            throw new Error("Invalid date for 'startDate'.");
          }
          nextStartDate = new Date(parsedStartIso);
        }

        const nextAmount =
          args.amount ?? (currentState.monthlyAmount > 0 ? currentState.monthlyAmount : undefined);
        if (nextAmount !== undefined && !hasLedgerDecimalPrecision(nextAmount)) {
          throw new Error(INSTALLMENT_AMOUNT_PRECISION_ERROR);
        }

        const fields = buildInstallmentFields({
          total: args.total ?? currentState.total,
          months: args.months ?? currentState.months,
          amount: nextAmount,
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
            updated,
            requireSavedMetadata(updated.metadata),
            defaultCurrency,
          ),
        };
      },
    }),
  };
}
