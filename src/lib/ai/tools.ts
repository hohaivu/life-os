import { tool } from "ai";
import { z } from "zod";
import type { PendingAction, Prisma } from "@prisma/client";
import { parseItemMetadata } from "@/lib/api";
import { db } from "@/lib/db";
import { computeSevenDayConsistency } from "@/lib/services/scheduler";
import {
  buildSavingsGoalMetadata,
  normalizeMonthlyEquivalent,
  toFinanceNumber,
} from "@/lib/services/finance";
import { createPendingAction, type SlackChannelRef } from "@/lib/services/pending-actions";
import {
  DOMAIN_ONLY_INCLUDE,
  DOMAIN_PROJECT_INCLUDE,
  findCanonicalDomainId,
  getLocalAnchorUtcDate,
  requireCanonicalDomainId,
} from "@/lib/services/life";
import { CANONICAL_DOMAIN_ENUM } from "@/lib/validators";
import { buildItemTools } from "./item-tools";
import { buildLifeTools } from "./life-tools";
import {
  formatDateKeyInTimezone,
  formatMonthKeyInTimezone,
  getDayBoundsInTimezone,
} from "./timezone";

export interface BuildManagerToolsOptions {
  source: string;
  channelRef?: SlackChannelRef | null;
  createdProposals: PendingAction[];
  defaultCurrency: "VND" | "USD";
  timezone: string;
}

async function findSavingsGoal(goalId?: string, title?: string) {
  if (goalId) {
    const item = await db.item.findUnique({ where: { id: goalId } });
    if (!item || item.type !== "finance") return null;
    const meta = parseItemMetadata(item.metadata);
    if (!meta || meta.kind !== "goal") return null;
    return { item, meta };
  }

  if (title) {
    const normalizedTitle = title.trim().toLowerCase();
    const candidates = await db.item.findMany({
      where: { type: "finance", status: { not: "archived" } },
      orderBy: { createdAt: "asc" },
    });
    for (const item of candidates) {
      const meta = parseItemMetadata(item.metadata);
      if (meta?.kind === "goal" && item.title.trim().toLowerCase() === normalizedTitle) {
        return { item, meta };
      }
    }
  }

  return null;
}

async function findRecurringExpense(transactionId?: string, title?: string) {
  if (transactionId) {
    return db.financeTransaction.findUnique({ where: { id: transactionId } });
  }

  if (title) {
    const normalized = title.trim().toLowerCase();
    const candidates = await db.financeTransaction.findMany({
      where: {
        kind: "expense",
        recurringRule: { in: ["daily", "weekly", "monthly", "yearly"] },
      },
      orderBy: { occurredAt: "desc" },
      take: 100,
    });
    return (
      candidates.find(
        (tx) =>
          (tx.note && tx.note.trim().toLowerCase() === normalized) ||
          tx.category.trim().toLowerCase() === normalized,
      ) ?? null
    );
  }

  return null;
}

export function buildManagerTools(opts: BuildManagerToolsOptions) {
  const { source, channelRef, createdProposals, defaultCurrency, timezone } = opts;

  return {
    getTodayContext: tool({
      description:
        "Fetch today's active tasks, scheduled time blocks, overdue tasks, active habits with today's logs, active projects, current month's finance summary & budgets, and long-term user memories.",
      inputSchema: z.object({}),
      execute: async () => {
        const now = new Date();
        const { dateKey, start: todayStart, end: todayEnd } = getDayBoundsInTimezone(now, timezone);
        const monthKey = formatMonthKeyInTimezone(now, timezone);
        const monthStart = new Date(`${monthKey}-01T00:00:00.000Z`);
        const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);

        const [
          activeTasks,
          todayTimeBlocks,
          overdueTasks,
          habits,
          projects,
          monthTransactions,
          monthBudgets,
          memories,
        ] = await Promise.all([
          db.item.findMany({
            where: {
              type: "task",
              status: "active",
              OR: [
                { dueDate: { gte: todayStart, lte: todayEnd } },
                { scheduledAt: { gte: todayStart, lte: todayEnd } },
                { timeBlockStart: { gte: todayStart, lte: todayEnd } },
                { dueDate: null, priority: { gte: 2 } },
              ],
            },
            include: DOMAIN_PROJECT_INCLUDE,
            orderBy: [{ priority: "desc" }, { dueDate: "asc" }],
            take: 25,
          }),
          db.item.findMany({
            where: {
              status: { in: ["active", "inbox"] },
              timeBlockStart: { gte: todayStart, lte: todayEnd },
            },
            orderBy: { timeBlockStart: "asc" },
            take: 20,
          }),
          db.item.findMany({
            where: {
              type: "task",
              status: "active",
              dueDate: { lt: todayStart },
            },
            include: { domain: { select: { key: true } } },
            orderBy: { dueDate: "asc" },
            take: 15,
          }),
          db.item.findMany({
            where: { type: "habit", status: "active" },
            include: {
              habitLogs: {
                where: { date: { gte: sevenDaysAgo } },
                orderBy: { date: "desc" },
              },
            },
            take: 20,
          }),
          db.project.findMany({
            where: { status: "active" },
            include: DOMAIN_ONLY_INCLUDE,
            orderBy: { updatedAt: "desc" },
            take: 15,
          }),
          db.financeTransaction.findMany({
            where: { occurredAt: { gte: monthStart } },
            orderBy: { occurredAt: "desc" },
            take: 200,
          }),
          db.financeBudget.findMany({
            where: { month: monthKey },
          }),
          db.userMemory.findMany({
            orderBy: { updatedAt: "desc" },
            take: 25,
          }),
        ]);

        let totalIncome = 0;
        let totalExpense = 0;
        let totalSaving = 0;
        const expenseByCategory: Record<string, number> = {};

        for (const tx of monthTransactions) {
          const amt = Number(tx.amount);
          if (tx.kind === "income") totalIncome += amt;
          else if (tx.kind === "saving") totalSaving += amt;
          else if (tx.kind === "expense") {
            totalExpense += amt;
            expenseByCategory[tx.category] = (expenseByCategory[tx.category] || 0) + amt;
          }
        }

        return {
          today: dateKey,
          timezone,
          month: monthKey,
          activeTasks: activeTasks.map((t) => ({
            id: t.id,
            title: t.title,
            domain: t.domain?.key ?? null,
            project: t.project?.name ?? null,
            priority: t.priority,
            durationMinutes: t.durationMinutes,
            dueDate: t.dueDate?.toISOString() ?? null,
            timeBlockStart: t.timeBlockStart?.toISOString() ?? null,
            timeBlockEnd: t.timeBlockEnd?.toISOString() ?? null,
            rescheduleCount: t.rescheduleCount,
          })),
          todayTimeBlocks: todayTimeBlocks.map((b) => ({
            id: b.id,
            title: b.title,
            start: b.timeBlockStart?.toISOString() ?? null,
            end: b.timeBlockEnd?.toISOString() ?? null,
            durationMinutes: b.durationMinutes,
          })),
          overdueTasks: overdueTasks.map((t) => ({
            id: t.id,
            title: t.title,
            domain: t.domain?.key ?? null,
            dueDate: t.dueDate?.toISOString() ?? null,
            durationMinutes: t.durationMinutes,
            rescheduleCount: t.rescheduleCount,
            lastSlipReason: t.lastSlipReason,
          })),
          habits: habits.map((h) => {
            const doneToday = h.habitLogs.some(
              (l) => formatDateKeyInTimezone(l.date, timezone) === dateKey,
            );
            return {
              id: h.id,
              title: h.title,
              doneToday,
              consistency7d: computeSevenDayConsistency(
                h.habitLogs.map((l) => l.date),
                now,
              ),
            };
          }),
          activeProjects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            domain: p.domain?.key ?? null,
            progress: p.progress,
            targetDate: p.targetDate?.toISOString() ?? null,
          })),
          financeSummary: {
            month: monthKey,
            currency: defaultCurrency,
            totalIncome,
            totalExpense,
            totalSaving,
            expenseByCategory,
            budgets: monthBudgets.map((b) => ({
              category: b.category,
              limitAmount: Number(b.limitAmount),
              spent: expenseByCategory[b.category] || 0,
              remaining: Number(b.limitAmount) - (expenseByCategory[b.category] || 0),
              currency: b.currency,
            })),
          },
          memories: memories.map((m) => ({
            category: m.category,
            key: m.key,
            value: m.value,
          })),
        };
      },
    }),

    searchItems: tool({
      description:
        "Search items (tasks, notes, goals, habits, events) across the 4 canonical domains (life, work, growth, finance) and projects.",
      inputSchema: z.object({
        query: z.string().optional().describe("Keyword to match in title or content"),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        type: z.string().optional(),
        status: z.string().optional(),
        limit: z.number().int().min(1).max(30).optional(),
      }),
      execute: async (input) => {
        const { query, domainKey, type, status, limit = 15 } = input;
        const where: Prisma.ItemWhereInput = {};
        if (type) where.type = type;
        if (status) where.status = status;
        if (domainKey !== undefined) {
          where.domainId = await requireCanonicalDomainId(domainKey);
        }
        if (query?.trim()) {
          where.OR = [
            { title: { contains: query.trim(), mode: "insensitive" } },
            { content: { contains: query.trim(), mode: "insensitive" } },
          ];
        }

        const [items, projects] = await Promise.all([
          db.item.findMany({
            where,
            include: DOMAIN_PROJECT_INCLUDE,
            orderBy: { updatedAt: "desc" },
            take: limit,
          }),
          query?.trim()
            ? db.project.findMany({
                where: {
                  OR: [
                    { name: { contains: query.trim(), mode: "insensitive" } },
                    { description: { contains: query.trim(), mode: "insensitive" } },
                  ],
                },
                include: { domain: { select: { key: true } } },
                take: 10,
              })
            : Promise.resolve([]),
        ]);

        return {
          items: items.map((i) => ({
            id: i.id,
            type: i.type,
            title: i.title,
            status: i.status,
            domain: i.domain?.key ?? null,
            project: i.project?.name ?? null,
            priority: i.priority,
            durationMinutes: i.durationMinutes,
            dueDate: i.dueDate?.toISOString() ?? null,
          })),
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            domain: p.domain?.key ?? null,
            progress: p.progress,
          })),
        };
      },
    }),

    quickCaptureItem: tool({
      description:
        "Immediately capture a single task, note, idea, or goal into Life OS under one of the 4 canonical domains (life, work, growth, finance).",
      inputSchema: z.object({
        title: z.string().min(1).max(500),
        domainKey: CANONICAL_DOMAIN_ENUM,
        type: z
          .enum(["task", "note", "idea", "goal", "habit", "event", "journal"])
          .optional()
          .default("task"),
        status: z.enum(["inbox", "active"]).optional().default("active"),
        content: z.string().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        durationMinutes: z.number().int().min(1).max(480).optional(),
        dueDate: z.string().optional().describe("ISO date/datetime string"),
        projectId: z.string().optional(),
      }),
      execute: async (args) => {
        const domainId = await requireCanonicalDomainId(args.domainKey);
        const parsedDue = args.dueDate ? new Date(args.dueDate) : null;
        const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;

        const created = await db.item.create({
          data: {
            type: args.type,
            title: args.title.trim(),
            content: args.content ?? null,
            domainId,
            projectId: args.projectId ?? null,
            status: args.status,
            priority: args.priority ?? 1,
            durationMinutes: args.durationMinutes ?? null,
            dueDate,
          },
          include: { domain: { select: { key: true } } },
        });

        return {
          captured: true,
          item: {
            id: created.id,
            title: created.title,
            type: created.type,
            status: created.status,
            domain: created.domain?.key ?? args.domainKey,
            dueDate: created.dueDate?.toISOString() ?? null,
          },
        };
      },
    }),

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
          transaction: {
            id: tx.id,
            kind: tx.kind,
            amount: Number(tx.amount),
            currency: tx.currency,
            category: tx.category,
            note: tx.note,
            recurringRule: tx.recurringRule,
            occurredAt: tx.occurredAt.toISOString(),
          },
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
          const percent = args.target > 0 ? Math.round((current / args.target) * 100) : 0;
          return {
            action: "create",
            goal: {
              id: item.id,
              title: item.title,
              target: args.target,
              current,
              currency,
              percent,
            },
          };
        }

        const found = await findSavingsGoal(args.goalId, args.title);
        if (!found) {
          throw new Error("Savings goal not found.");
        }
        const { item: goal, meta } = found;
        const existingTarget = toFinanceNumber(meta.target ?? meta.amount);
        const existingCurrent = toFinanceNumber(meta.current);
        const goalCurrency =
          args.currency ??
          (typeof meta.currency === "string" && meta.currency ? meta.currency : defaultCurrency);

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
          const nextCurrent = existingCurrent + args.contributeAmount;
          const nextMetadata = buildSavingsGoalMetadata({
            target: existingTarget,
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

          const percent = existingTarget > 0 ? Math.round((nextCurrent / existingTarget) * 100) : 0;
          return {
            action: "contribute",
            goal: {
              id: goal.id,
              title: goal.title,
              target: existingTarget,
              current: nextCurrent,
              currency: goalCurrency,
              percent,
            },
            transactionId,
          };
        }

        // action === "update"
        const nextTitle = args.title ?? goal.title;
        const nextTarget = args.target ?? existingTarget;
        const nextCurrent = args.current ?? existingCurrent;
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
        const percent = nextTarget > 0 ? Math.round((nextCurrent / nextTarget) * 100) : 0;
        return {
          action: "update",
          goal: {
            id: updated.id,
            title: updated.title,
            target: nextTarget,
            current: nextCurrent,
            currency: goalCurrency,
            percent,
          },
        };
      },
    }),

    manageRecurringExpense: tool({
      description:
        "Create, update, or delete a recurring expense / subscription ('Chi phí định kỳ') in Finance (daily, weekly, monthly, or yearly) and return its normalized monthly equivalent.",
      inputSchema: z.object({
        action: z.enum(["create", "update", "delete"]),
        transactionId: z
          .string()
          .min(1)
          .optional()
          .describe("Existing recurring expense transaction ID (optional if title matches)"),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Subscription/expense name stored in note (required for create; fallback lookup or rename)",
          ),
        category: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe("Category e.g. Hóa đơn, Giải trí, Nhà cửa (required for create)"),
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
        occurredAt: z.string().optional().describe("Optional ISO date (defaults to now)"),
      }),
      execute: async (args) => {
        if (args.action === "create") {
          if (!args.title || !args.category || !args.amount || !args.recurringRule) {
            throw new Error(
              "Creating a recurring expense requires 'title', 'category', 'amount', and 'recurringRule'.",
            );
          }
          const currency = args.currency ?? defaultCurrency;
          const parsedDate = args.occurredAt ? new Date(args.occurredAt) : new Date();
          const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

          const tx = await db.financeTransaction.create({
            data: {
              kind: "expense",
              amount: args.amount,
              currency,
              category: args.category,
              note: args.title,
              recurringRule: args.recurringRule,
              occurredAt: safeDate,
            },
          });
          const amount = Number(tx.amount);
          const rule = tx.recurringRule ?? args.recurringRule;
          return {
            action: "create",
            subscription: {
              id: tx.id,
              title: tx.note?.trim() || tx.category,
              category: tx.category,
              amount,
              currency: tx.currency,
              recurringRule: rule,
              monthlyEquivalent: normalizeMonthlyEquivalent(amount, rule),
            },
          };
        }

        const existing = await findRecurringExpense(args.transactionId, args.title);
        if (!existing) {
          throw new Error("Recurring expense transaction not found.");
        }

        if (args.action === "delete") {
          await db.financeTransaction.delete({ where: { id: existing.id } });
          return {
            action: "delete",
            deleted: true,
            id: existing.id,
            title: existing.note || existing.category,
          };
        }

        // action === "update"
        const updateData: Prisma.FinanceTransactionUncheckedUpdateInput = {};
        if (args.title !== undefined) updateData.note = args.title;
        if (args.category !== undefined) updateData.category = args.category;
        if (args.amount !== undefined) updateData.amount = args.amount;
        if (args.recurringRule !== undefined) updateData.recurringRule = args.recurringRule;
        if (args.currency !== undefined) updateData.currency = args.currency;

        const updated = await db.financeTransaction.update({
          where: { id: existing.id },
          data: updateData,
        });
        const amount = Number(updated.amount);
        const rule = updated.recurringRule ?? "monthly";
        return {
          action: "update",
          subscription: {
            id: updated.id,
            title: updated.note?.trim() || updated.category,
            category: updated.category,
            amount,
            currency: updated.currency,
            recurringRule: rule,
            monthlyEquivalent: normalizeMonthlyEquivalent(amount, rule),
          },
        };
      },
    }),

    completeTask: tool({
      description: "Mark a task item as done right away.",
      inputSchema: z.object({
        itemId: z.string().min(1),
      }),
      execute: async ({ itemId }) => {
        const updated = await db.item.update({
          where: { id: itemId },
          data: { status: "done", completedAt: new Date() },
        });
        return {
          completed: true,
          id: updated.id,
          title: updated.title,
          completedAt: updated.completedAt?.toISOString() ?? null,
        };
      },
    }),

    toggleHabit: tool({
      description:
        "Toggle today's completion log for an active habit without resetting streaks (supports optional quantitative `value`).",
      inputSchema: z.object({
        itemId: z.string().min(1),
        date: z.string().optional().describe("YYYY-MM-DD date; defaults to today in user timezone"),
        value: z
          .number()
          .int()
          .min(1)
          .max(10000)
          .optional()
          .describe("Completion count/amount for quantitative habits; defaults to 1"),
        note: z.string().optional(),
      }),
      execute: async (input) => {
        const { itemId, date, value, note } = input;
        const now = new Date();
        const { todayKey, todayUtc, sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);
        const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : todayKey;
        const dayUtc = new Date(`${dateKey}T00:00:00.000Z`);
        const nextDayUtc = new Date(dayUtc.getTime() + 86400_000);

        const existing = await db.habitLog.findFirst({
          where: {
            itemId,
            date: { gte: dayUtc, lt: nextDayUtc },
          },
        });

        let logged: boolean;
        if (existing) {
          await db.habitLog.delete({ where: { id: existing.id } });
          logged = false;
        } else {
          await db.habitLog.create({
            data: { itemId, date: dayUtc, value: value ?? 1, note: note ?? null },
          });
          logged = true;
        }

        const recentLogs = await db.habitLog.findMany({
          where: { itemId, date: { gte: sevenDayWindowStartUtc } },
        });
        const consistency7d = computeSevenDayConsistency(
          recentLogs.map((l) => l.date),
          todayUtc,
        );

        return { itemId, date: dateKey, logged, value: logged ? (value ?? 1) : 0, consistency7d };
      },
    }),

    ...buildLifeTools({ timezone }),
    ...buildItemTools(),

    saveUserMemory: tool({
      description:
        "Save or update a durable preference, energy pattern, constraint, or slip pattern in long-term UserMemory.",
      inputSchema: z.object({
        category: z.string().min(1).max(60),
        key: z.string().min(1).max(120),
        value: z.string().min(1).max(1000),
        confidence: z.number().min(0).max(1).optional(),
      }),
      execute: async ({ category, key, value, confidence = 1 }) => {
        const mem = await db.userMemory.upsert({
          where: { key: key.trim() },
          update: { category: category.trim(), value: value.trim(), confidence },
          create: {
            category: category.trim(),
            key: key.trim(),
            value: value.trim(),
            confidence,
          },
        });
        return { saved: true, id: mem.id, category: mem.category, key: mem.key, value: mem.value };
      },
    }),

    // ─── HITL-Gated Proposal Tools ───────────────────────────────────────────
    proposeGoalDecomposition: tool({
      description:
        "Propose breaking a big or vague goal into a Project and tiny, doable 15-30 minute task steps. Requires user approval (HITL) before saving.",
      inputSchema: z.object({
        summary: z.string().min(1).max(300),
        goalTitle: z.string().min(1).max(200),
        description: z.string().optional(),
        domainKey: CANONICAL_DOMAIN_ENUM,
        targetDate: z.string().optional(),
        tasks: z
          .array(
            z.object({
              title: z.string().min(1).max(300),
              content: z.string().optional(),
              durationMinutes: z.number().int().min(5).max(90).default(25),
              dueDate: z.string().optional(),
              priority: z.number().int().min(0).max(4).optional(),
              energy: z.number().int().min(0).max(3).optional(),
            }),
          )
          .min(1)
          .max(12),
      }),
      execute: async (args) => {
        await requireCanonicalDomainId(args.domainKey);
        const proposal = await createPendingAction({
          source,
          channelRef,
          actionType: "decompose_goal",
          summary: args.summary,
          payload: {
            goalTitle: args.goalTitle,
            description: args.description,
            domainKey: args.domainKey,
            targetDate: args.targetDate,
            tasks: args.tasks,
          },
        });
        createdProposals.push(proposal);
        return {
          pendingActionId: proposal.id,
          status: proposal.status,
          actionType: proposal.actionType,
          summary: proposal.summary,
          taskCount: args.tasks.length,
        };
      },
    }),

    proposeDailyTimeBlocks: tool({
      description:
        "Propose realistic daily time blocks (with buffer time and 15-30m chunks) for existing tasks or focus blocks. Requires user approval (HITL).",
      inputSchema: z.object({
        summary: z.string().min(1).max(300),
        date: z.string().describe("YYYY-MM-DD"),
        blocks: z
          .array(
            z.object({
              itemId: z.string().optional(),
              title: z.string().min(1).max(300),
              timeBlockStart: z.string().describe("ISO timestamp"),
              timeBlockEnd: z.string().describe("ISO timestamp"),
              durationMinutes: z.number().int().min(5).max(240).optional(),
              domainKey: CANONICAL_DOMAIN_ENUM.optional(),
            }),
          )
          .min(1)
          .max(12),
      }),
      execute: async (args) => {
        const suppliedDomainKeys = new Set<string>();
        for (const block of args.blocks) {
          if (block.domainKey !== undefined) {
            suppliedDomainKeys.add(block.domainKey);
          }
        }
        for (const domainKey of suppliedDomainKeys) {
          await requireCanonicalDomainId(domainKey);
        }
        const proposal = await createPendingAction({
          source,
          channelRef,
          actionType: "time_block",
          summary: args.summary,
          payload: {
            date: args.date,
            blocks: args.blocks,
          },
        });
        createdProposals.push(proposal);
        return {
          pendingActionId: proposal.id,
          status: proposal.status,
          actionType: proposal.actionType,
          summary: proposal.summary,
          blockCount: args.blocks.length,
        };
      },
    }),

    proposeGuiltFreeReschedule: tool({
      description:
        "Propose a compassionate, guilt-free reschedule for overdue or slipped tasks to upcoming days. Requires user approval (HITL).",
      inputSchema: z.object({
        summary: z.string().min(1).max(300),
        slipReason: z.string().max(300).optional(),
        updates: z
          .array(
            z.object({
              itemId: z.string().min(1),
              title: z.string().optional(),
              dueDate: z.string().optional(),
              scheduledAt: z.string().optional(),
              timeBlockStart: z.string().optional(),
              timeBlockEnd: z.string().optional(),
              lastSlipReason: z.string().optional(),
            }),
          )
          .min(1)
          .max(15),
      }),
      execute: async (args) => {
        const proposal = await createPendingAction({
          source,
          channelRef,
          actionType: "reschedule",
          summary: args.summary,
          payload: {
            slipReason: args.slipReason,
            updates: args.updates,
          },
        });
        createdProposals.push(proposal);
        return {
          pendingActionId: proposal.id,
          status: proposal.status,
          actionType: proposal.actionType,
          summary: proposal.summary,
          rescheduleCount: args.updates.length,
        };
      },
    }),

    proposeBudgetUpdate: tool({
      description:
        "Propose creating or adjusting a monthly category budget in VND or USD. Requires user approval (HITL).",
      inputSchema: z.object({
        summary: z.string().min(1).max(300),
        month: z.string().regex(/^\d{4}-\d{2}$/),
        category: z.string().min(1).max(80),
        limitAmount: z.number().nonnegative(),
        currency: z.enum(["VND", "USD"]).optional(),
      }),
      execute: async (args) => {
        const proposal = await createPendingAction({
          source,
          channelRef,
          actionType: "budget_update",
          summary: args.summary,
          payload: {
            month: args.month,
            category: args.category,
            limitAmount: args.limitAmount,
            currency: args.currency ?? defaultCurrency,
          },
        });
        createdProposals.push(proposal);
        return {
          pendingActionId: proposal.id,
          status: proposal.status,
          actionType: proposal.actionType,
          summary: proposal.summary,
        };
      },
    }),
  };
}
