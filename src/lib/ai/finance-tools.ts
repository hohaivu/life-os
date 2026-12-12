import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { db } from "@/lib/db";
import {
  defaultInstallmentAmount,
  installmentState,
  isInstallmentMeta,
  isSubscriptionMeta,
  normalizeMonthlyEquivalent,
  payInstallment,
  toFinanceNumber,
} from "@/lib/finance-commitments";
import { findCanonicalDomainId, parseIsoDateInput, toIsoOrNull } from "@/lib/services/life";
import type {
  FinanceInstallmentItem,
  FinanceMetadata,
  FinanceSubscriptionItem,
} from "@/types/life-os";

interface FinanceItemRow {
  id: string;
  type: string;
  title: string;
  status: string;
  startDate: Date | null;
  dueDate: Date | null;
  metadata: string | null;
}

async function findFinanceCommitmentItem(opts: {
  id?: string;
  title?: string;
  predicate: (meta: FinanceMetadata | null | undefined) => boolean;
  pluralLabel: string;
  idFieldName: string;
}): Promise<{ item: FinanceItemRow; meta: FinanceMetadata } | null> {
  if (opts.id) {
    const item = await db.item.findUnique({ where: { id: opts.id } });
    if (!item || item.type !== "finance" || item.status === "archived") return null;
    const meta = parseItemMetadata(item.metadata);
    if (!meta || !opts.predicate(meta)) return null;
    return { item, meta };
  }

  if (opts.title) {
    const trimmedTitle = opts.title.trim();
    if (!trimmedTitle) return null;
    const normalized = trimmedTitle.toLowerCase();
    const candidates = await db.item.findMany({
      where: { type: "finance", status: "active" },
      orderBy: { createdAt: "asc" },
    });
    const matches: Array<{ item: FinanceItemRow; meta: FinanceMetadata }> = [];
    for (const candidate of candidates) {
      const meta = parseItemMetadata(candidate.metadata);
      if (meta && opts.predicate(meta) && candidate.title.trim().toLowerCase() === normalized) {
        matches.push({ item: candidate, meta });
      }
    }
    if (matches.length > 1) {
      const ids = matches
        .slice(0, 5)
        .map((m) => m.item.id)
        .join(", ");
      throw new Error(
        `Multiple ${opts.pluralLabel} match title "${trimmedTitle}" (${ids}). Please provide an explicit ${opts.idFieldName} instead.`,
      );
    }
    return matches[0] ?? null;
  }

  return null;
}

function resolveCurrency(meta: FinanceMetadata, fallback: "VND" | "USD"): string {
  return typeof meta.currency === "string" && meta.currency.trim()
    ? meta.currency.trim()
    : fallback;
}

function serializeSubscriptionItem(
  item: { id: string; title: string; dueDate?: Date | string | null },
  meta: FinanceMetadata,
  defaultCurrency: "VND" | "USD",
): FinanceSubscriptionItem {
  const amount = toFinanceNumber(meta.amount);
  const recurringRule =
    typeof meta.recurring === "string" && meta.recurring.trim() ? meta.recurring.trim() : "monthly";
  const category =
    typeof meta.category === "string" && meta.category.trim() ? meta.category.trim() : "Hóa đơn";
  return {
    id: item.id,
    title: item.title,
    category,
    amount,
    currency: resolveCurrency(meta, defaultCurrency),
    recurringRule,
    monthlyEquivalent: normalizeMonthlyEquivalent(amount, recurringRule),
    dueDate: toIsoOrNull(item.dueDate),
  };
}

function serializeInstallmentItem(
  item: {
    id: string;
    title: string;
    startDate?: Date | string | null;
    dueDate?: Date | string | null;
  },
  meta: FinanceMetadata,
  defaultCurrency: "VND" | "USD",
): FinanceInstallmentItem {
  const state = installmentState(meta, item.startDate);
  const provider =
    typeof meta.provider === "string" && meta.provider.trim() ? meta.provider.trim() : null;
  return {
    id: item.id,
    title: item.title,
    provider,
    total: state.total,
    months: state.months,
    paidCount: state.paidCount,
    remainingCount: state.remainingCount,
    monthlyAmount: state.monthlyAmount,
    remainingAmount: state.remainingAmount,
    currency: resolveCurrency(meta, defaultCurrency),
    startDate: toIsoOrNull(item.startDate),
    dueDate: state.finished ? null : toIsoOrNull(state.nextDueDate ?? item.dueDate),
  };
}

export function buildFinanceTools(opts: { defaultCurrency: "VND" | "USD" }) {
  const { defaultCurrency } = opts;

  return {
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
          const currency = args.currency ?? defaultCurrency;
          const category = args.category ?? "Hóa đơn";
          const dueDate = args.nextDueDate
            ? (parseIsoDateInput(args.nextDueDate, "nextDueDate") ?? new Date())
            : new Date();
          const financeDomainId = await findCanonicalDomainId("finance");
          const metadata: FinanceMetadata = {
            kind: "subscription",
            amount: args.amount,
            currency,
            recurring: args.recurringRule,
            category,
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
          const createdMeta = parseItemMetadata(created.metadata) ?? metadata;
          return {
            action: "create",
            subscription: serializeSubscriptionItem(
              {
                id: created.id,
                title: created.title ?? args.title,
                dueDate: created.dueDate !== undefined ? created.dueDate : dueDate,
              },
              createdMeta,
              defaultCurrency,
            ),
          };
        }

        const found = await findFinanceCommitmentItem({
          id: args.subscriptionId,
          title: args.title,
          predicate: isSubscriptionMeta,
          pluralLabel: "subscriptions",
          idFieldName: "subscriptionId",
        });
        if (!found) {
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

        const nextAmount = args.amount ?? toFinanceNumber(existingMeta.amount);
        const nextCurrency = args.currency ?? resolveCurrency(existingMeta, defaultCurrency);
        const nextRecurring =
          args.recurringRule ??
          (typeof existingMeta.recurring === "string" && existingMeta.recurring.trim()
            ? existingMeta.recurring.trim()
            : "monthly");
        const nextCategory =
          args.category ??
          (typeof existingMeta.category === "string" && existingMeta.category.trim()
            ? existingMeta.category.trim()
            : "Hóa đơn");
        const nextMetadata: FinanceMetadata = {
          ...existingMeta,
          kind: "subscription",
          amount: nextAmount,
          currency: nextCurrency,
          recurring: nextRecurring,
          category: nextCategory,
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
        const updatedMeta = parseItemMetadata(updated.metadata) ?? nextMetadata;
        const resolvedDueDate =
          updated.dueDate !== undefined
            ? updated.dueDate
            : nextDueDate !== undefined
              ? nextDueDate
              : existing.dueDate;

        return {
          action: "update",
          subscription: serializeSubscriptionItem(
            {
              id: updated.id,
              title: updated.title ?? nextTitle,
              dueDate: resolvedDueDate,
            },
            updatedMeta,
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
          return {
            action: "list",
            count: installments.length,
            installments,
          };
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
          const currency = args.currency ?? defaultCurrency;
          const monthlyAmount =
            args.amount ?? defaultInstallmentAmount(args.total, args.months, currency);
          const paidCount = Math.min(args.months, Math.max(0, args.paidCount ?? 0));
          const trimmedProvider =
            typeof args.provider === "string" && args.provider.trim() ? args.provider.trim() : null;
          const metadata: FinanceMetadata = {
            kind: "installment",
            total: args.total,
            months: args.months,
            amount: monthlyAmount,
            currency,
            paidCount,
            ...(trimmedProvider ? { provider: trimmedProvider } : {}),
          };
          const state = installmentState(metadata, parsedStart);
          const status = state.finished ? "done" : "active";
          const dueDate = state.nextDueDate;
          const financeDomainId = await findCanonicalDomainId("finance");

          const created = await db.item.create({
            data: {
              type: "finance",
              title: args.title,
              status,
              domainId: financeDomainId,
              startDate: parsedStart,
              dueDate,
              metadata: JSON.stringify(metadata),
            },
          });
          const createdMeta = parseItemMetadata(created.metadata) ?? metadata;
          return {
            action: "create",
            installment: serializeInstallmentItem(
              {
                id: created.id,
                title: created.title ?? args.title,
                startDate: created.startDate !== undefined ? created.startDate : parsedStart,
                dueDate: created.dueDate !== undefined ? created.dueDate : dueDate,
              },
              createdMeta,
              defaultCurrency,
            ),
          };
        }

        const found = await findFinanceCommitmentItem({
          id: args.installmentId,
          title: args.title,
          predicate: isInstallmentMeta,
          pluralLabel: "installments",
          idFieldName: "installmentId",
        });
        if (!found) {
          throw new Error("Installment not found.");
        }
        const { item: existing, meta: existingMeta } = found;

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
          const beforeState = installmentState(existingMeta, existing.startDate);
          const payment = payInstallment(existingMeta, existing.startDate);

          const updated = await db.item.update({
            where: { id: existing.id },
            data: {
              metadata: JSON.stringify(payment.metadata),
              dueDate: payment.dueDate,
              status: payment.status,
            },
          });

          const itemCurrency = resolveCurrency(payment.metadata, defaultCurrency);
          let transactionId: string | null = null;
          if (args.logTransaction !== false) {
            const tx = await db.financeTransaction.create({
              data: {
                kind: "expense",
                amount: beforeState.monthlyAmount,
                currency: itemCurrency,
                category: "Trả góp",
                note: existing.title,
                occurredAt: new Date(),
              },
            });
            transactionId = tx.id;
          }

          const updatedMeta = parseItemMetadata(updated.metadata) ?? payment.metadata;
          return {
            action: "pay",
            installment: serializeInstallmentItem(
              {
                id: updated.id,
                title: updated.title ?? existing.title,
                startDate: updated.startDate !== undefined ? updated.startDate : existing.startDate,
                dueDate: updated.dueDate !== undefined ? updated.dueDate : payment.dueDate,
              },
              updatedMeta,
              defaultCurrency,
            ),
            transactionId,
          };
        }

        // action === "update"
        const currentState = installmentState(existingMeta, existing.startDate);
        const nextTotal = args.total ?? currentState.total;
        const nextMonths = args.months ?? currentState.months;
        const nextPaidCount = Math.min(
          nextMonths,
          Math.max(0, args.paidCount ?? currentState.paidCount),
        );
        const nextCurrency = args.currency ?? resolveCurrency(existingMeta, defaultCurrency);
        const nextAmount =
          args.amount ??
          (currentState.monthlyAmount > 0
            ? currentState.monthlyAmount
            : defaultInstallmentAmount(nextTotal, nextMonths, nextCurrency));
        const nextStartDate =
          args.startDate !== undefined
            ? parseIsoDateInput(args.startDate, "startDate")
            : existing.startDate;
        if (args.startDate !== undefined && !nextStartDate) {
          throw new Error("Invalid date for 'startDate'.");
        }

        let nextProvider: string | null | undefined = existingMeta.provider;
        if (args.provider === null) {
          nextProvider = undefined;
        } else if (args.provider !== undefined) {
          const trimmed = args.provider.trim();
          nextProvider = trimmed || undefined;
        }

        const nextMeta: FinanceMetadata = {
          ...existingMeta,
          kind: "installment",
          total: nextTotal,
          months: nextMonths,
          amount: nextAmount,
          currency: nextCurrency,
          paidCount: nextPaidCount,
        };
        if (nextProvider) {
          nextMeta.provider = nextProvider;
        } else {
          delete nextMeta.provider;
        }
        delete nextMeta.recurring;

        const nextState = installmentState(nextMeta, nextStartDate);
        const nextStatus = nextState.finished ? "done" : "active";
        const nextTitle =
          args.newTitle ?? (args.installmentId && args.title ? args.title : existing.title);

        const updated = await db.item.update({
          where: { id: existing.id },
          data: {
            title: nextTitle,
            startDate: nextStartDate ?? null,
            dueDate: nextState.nextDueDate,
            status: nextStatus,
            metadata: JSON.stringify(nextMeta),
          },
        });
        const updatedMeta = parseItemMetadata(updated.metadata) ?? nextMeta;
        return {
          action: "update",
          installment: serializeInstallmentItem(
            {
              id: updated.id,
              title: updated.title ?? nextTitle,
              startDate:
                updated.startDate !== undefined ? updated.startDate : (nextStartDate ?? null),
              dueDate: updated.dueDate !== undefined ? updated.dueDate : nextState.nextDueDate,
            },
            updatedMeta,
            defaultCurrency,
          ),
        };
      },
    }),
  };
}
