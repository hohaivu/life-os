import { tool } from "ai";
import { z } from "zod";
import type { PendingAction, Prisma } from "@prisma/client";
import { parseItemMetadata } from "@/lib/api";
import { toIsoOrNull } from "@/lib/dates";
import { db } from "@/lib/db";
import { budgetBalance, sumExpenseByCategory } from "@/lib/finance-commitments";
import { HABIT_LEVELS } from "@/lib/constants";
import { computeSevenDayConsistency } from "@/lib/services/scheduler";
import { createPendingAction, type SlackChannelRef } from "@/lib/services/pending-actions";
import {
  buildItemTextSearchOr,
  DOMAIN_ONLY_INCLUDE,
  DOMAIN_PROJECT_INCLUDE,
  requireCanonicalDomainId,
  toggleHabitLogForDayKey,
} from "@/lib/services/life";
import type { PendingActionPayload } from "@/types/life-os";
import {
  CANONICAL_DOMAIN_ENUM,
  COMMITMENT_ENUM,
  ENVELOPE_TYPES,
  FINANCE_CURRENCY_ENUM,
  isCommittedState,
  normalizeObligationFields,
  PROMISED_TO_SCHEMA,
} from "@/lib/validators";
import { buildCoolingOffTools } from "./cooling-off-tools";
import { buildFinanceTools } from "./finance-tools";
import { buildFinanceTransactionTools, type LoggedTransaction } from "./finance-transaction-tools";
import {
  completeTaskOutputSchema,
  getTodayContextOutputSchema,
  proposalOutputSchema,
  proposeBudgetUpdateOutputSchema,
  proposeDailyTimeBlocksOutputSchema,
  proposeGoalDecompositionOutputSchema,
  proposeGuiltFreeRescheduleOutputSchema,
  quickCaptureItemOutputSchema,
  saveUserMemoryOutputSchema,
  searchItemsOutputSchema,
  toggleHabitOutputSchema,
} from "./output-schemas/core";
import { buildCaptureTools } from "./capture-tools";
import { buildFocusTools } from "./focus-tools";
import { buildItemTools } from "./item-tools";
import { buildLifeTools } from "./life-tools";
import { buildPracticeTools } from "./practice-tools";
import { buildReminderTools } from "./reminder-tools";
import { buildSafeToSpendTools } from "./safe-to-spend-tools";
import {
  formatMonthKeyInTimezone,
  getDayBoundsInTimezone,
  getLocalAnchorUtcDate,
  getMonthBoundsInTimezone,
  toStoredDateKey,
} from "./timezone";

export interface BuildManagerToolsOptions {
  source: string;
  channelRef?: SlackChannelRef | null;
  createdProposals: PendingAction[];
  defaultCurrency: "VND" | "USD";
  timezone: string;
  loggedTransactions?: LoggedTransaction[];
}

export function buildManagerTools(opts: BuildManagerToolsOptions) {
  const { source, channelRef, createdProposals, defaultCurrency, timezone } = opts;

  async function recordProposal<T extends Record<string, unknown> = Record<string, never>>(
    actionType: string,
    summary: string,
    payload: PendingActionPayload,
    extra?: T,
  ): Promise<z.infer<typeof proposalOutputSchema> & T> {
    const proposal = await createPendingAction({
      source,
      channelRef,
      actionType,
      summary,
      payload,
    });
    createdProposals.push(proposal);
    return {
      pendingActionId: proposal.id,
      status: proposal.status,
      actionType: proposal.actionType,
      summary: proposal.summary,
      ...(extra as T),
    };
  }

  return {
    getTodayContext: tool({
      description:
        "Fetch today's active tasks, scheduled time blocks, overdue tasks, active habits with today's logs, active projects, current month's finance summary & budgets, and long-term user memories.",
      inputSchema: z.object({}),
      outputSchema: getTodayContextOutputSchema,
      execute: async (): Promise<z.infer<typeof getTodayContextOutputSchema>> => {
        const now = new Date();
        const { dateKey, start: todayStart, end: todayEnd } = getDayBoundsInTimezone(now, timezone);
        const monthKey = formatMonthKeyInTimezone(now, timezone);
        const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone(monthKey, timezone);
        const { todayUtc, sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);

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
                where: { date: { gte: sevenDayWindowStartUtc } },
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
            where: { occurredAt: { gte: monthStart, lt: monthEnd } },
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
        const expenseByCategoryMap = sumExpenseByCategory(monthTransactions);

        for (const tx of monthTransactions) {
          const amt = Number(tx.amount);
          if (tx.kind === "income") totalIncome += amt;
          else if (tx.kind === "saving") totalSaving += amt;
          else if (tx.kind === "expense") totalExpense += amt;
        }

        return {
          today: dateKey,
          timezone,
          month: monthKey,
          activeTasks: activeTasks.map((t) => ({
            id: t.id,
            title: t.title,
            content: t.content ?? null,
            domain: t.domain?.key ?? null,
            project: t.project?.name ?? null,
            priority: t.priority,
            energy: t.energy,
            durationMinutes: t.durationMinutes,
            dueDate: t.dueDate?.toISOString() ?? null,
            timeBlockStart: t.timeBlockStart?.toISOString() ?? null,
            timeBlockEnd: t.timeBlockEnd?.toISOString() ?? null,
            rescheduleCount: t.rescheduleCount,
          })),
          todayTimeBlocks: todayTimeBlocks.map((b) => ({
            id: b.id,
            title: b.title,
            content: b.content ?? null,
            energy: b.energy,
            start: b.timeBlockStart?.toISOString() ?? null,
            end: b.timeBlockEnd?.toISOString() ?? null,
            durationMinutes: b.durationMinutes,
          })),
          overdueTasks: overdueTasks.map((t) => ({
            id: t.id,
            title: t.title,
            content: t.content ?? null,
            domain: t.domain?.key ?? null,
            energy: t.energy,
            dueDate: t.dueDate?.toISOString() ?? null,
            durationMinutes: t.durationMinutes,
            rescheduleCount: t.rescheduleCount,
            lastSlipReason: t.lastSlipReason,
          })),
          habits: habits.map((h) => {
            const doneToday = h.habitLogs.some((l) => toStoredDateKey(l.date) === dateKey);
            return {
              id: h.id,
              title: h.title,
              minLabel: parseItemMetadata(h.metadata)?.minLabel ?? null,
              doneToday,
              consistency7d: computeSevenDayConsistency(
                h.habitLogs.map((l) => l.date),
                todayUtc,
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
            expenseByCategory: Object.fromEntries(expenseByCategoryMap),
            budgets: monthBudgets.map((b) => ({
              category: b.category,
              envelopeType: b.envelopeType,
              ...budgetBalance(b, expenseByCategoryMap),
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
      outputSchema: searchItemsOutputSchema,
      execute: async (input): Promise<z.infer<typeof searchItemsOutputSchema>> => {
        const { query, domainKey, type, status, limit = 15 } = input;
        const where: Prisma.ItemWhereInput = {};
        if (type) where.type = type;
        if (status) where.status = status;
        if (domainKey !== undefined) {
          where.domainId = await requireCanonicalDomainId(domainKey);
        }
        const searchOr = buildItemTextSearchOr(query);
        if (searchOr) {
          where.OR = searchOr;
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
        "Immediately capture a single task, note, idea, or goal into Life OS under one of the 4 canonical domains (life, work, growth, finance). Defaults to commitment 'idea' (status 'inbox'), or 'commit' when status is 'active' and commitment is omitted; explicit commitment values are always kept.",
      inputSchema: z.object({
        title: z.string().min(1).max(500),
        domainKey: CANONICAL_DOMAIN_ENUM,
        type: z
          .enum(["task", "note", "idea", "goal", "habit", "event", "journal"])
          .optional()
          .default("task"),
        commitment: COMMITMENT_ENUM.optional().describe(
          "Commitment state; defaults to 'idea' (or 'commit' when status is 'active' and commitment is omitted). Explicit values are always kept.",
        ),
        hardDeadline: z
          .boolean()
          .optional()
          .describe(
            "True only for a real external deadline (commit/scheduled only; cleared on idea/want)",
          ),
        promisedTo: PROMISED_TO_SCHEMA.describe(
          "Free-text person name this item is promised to (commit/scheduled only; cleared on idea/want)",
        ),
        status: z.enum(["inbox", "active"]).optional(),
        content: z.string().optional(),
        priority: z.number().int().min(0).max(4).optional(),
        durationMinutes: z.number().int().min(1).max(480).optional(),
        dueDate: z.string().optional().describe("ISO date/datetime string"),
        projectId: z.string().optional(),
      }),
      outputSchema: quickCaptureItemOutputSchema,
      execute: async (args): Promise<z.infer<typeof quickCaptureItemOutputSchema>> => {
        const domainId = await requireCanonicalDomainId(args.domainKey);
        const parsedDue = args.dueDate ? new Date(args.dueDate) : null;
        const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;
        const obligation = normalizeObligationFields(
          {
            status: args.status,
            commitment: args.commitment,
            hardDeadline: args.hardDeadline,
            promisedTo: args.promisedTo,
          },
          { commitment: "idea" },
        );
        const commitment = obligation.commitment ?? "idea";
        const status = args.status ?? (isCommittedState(commitment) ? "active" : "inbox");

        const created = await db.item.create({
          data: {
            type: args.type,
            title: args.title.trim(),
            content: args.content ?? null,
            domainId,
            projectId: args.projectId ?? null,
            status,
            ...obligation,
            commitment,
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
            commitment: created.commitment,
            hardDeadline: created.hardDeadline ?? false,
            promisedTo: created.promisedTo ?? null,
            domain: created.domain?.key ?? args.domainKey,
            dueDate: created.dueDate?.toISOString() ?? null,
          },
        };
      },
    }),

    ...buildFinanceTransactionTools(opts),

    ...buildCoolingOffTools(opts),

    ...buildFinanceTools({ defaultCurrency }),

    ...buildSafeToSpendTools({ defaultCurrency }),

    completeTask: tool({
      description: "Mark a task item as done right away.",
      inputSchema: z.object({
        itemId: z.string().min(1),
      }),
      outputSchema: completeTaskOutputSchema,
      execute: async ({ itemId }): Promise<z.infer<typeof completeTaskOutputSchema>> => {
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
        "Toggle a day's completion log for an active habit (supports optional quantitative `value`). Pass `level: \"minimum\"` when the owner did only the habit's minimum version (`minLabel`): the minimum counts fully toward the 7-day momentum and must never be called a miss. Toggling the same level again removes that day's log; toggling the other level switches it.",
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
        level: z
          .enum(HABIT_LEVELS)
          .optional()
          .describe("normal (default) or minimum (the habit's minLabel version)"),
      }),
      outputSchema: toggleHabitOutputSchema,
      execute: async (input): Promise<z.infer<typeof toggleHabitOutputSchema>> => {
        const { itemId, date, value, note } = input;
        const now = new Date();
        const { todayKey, todayUtc, sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);
        const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : todayKey;

        const toggled = await toggleHabitLogForDayKey({
          itemId,
          dateKey,
          value,
          note,
          level: input.level,
        });

        const recentLogs = await db.habitLog.findMany({
          where: { itemId, date: { gte: sevenDayWindowStartUtc } },
        });
        const consistency7d = computeSevenDayConsistency(
          recentLogs.map((l) => l.date),
          todayUtc,
        );

        return {
          itemId,
          date: dateKey,
          logged: toggled.logged,
          level: toggled.level,
          // The persisted value: a level switch keeps the day's existing value.
          value: toggled.logged ? toggled.log.value : 0,
          consistency7d,
        };
      },
    }),

    ...buildLifeTools({ timezone }),
    ...buildPracticeTools({ timezone }),
    ...buildReminderTools({ timezone }),
    ...buildItemTools(),
    ...buildFocusTools({ timezone }),
    ...buildCaptureTools({ timezone }),

    saveUserMemory: tool({
      description:
        "Save or update a durable preference, energy pattern, constraint, or slip pattern in long-term UserMemory.",
      inputSchema: z.object({
        category: z.string().min(1).max(60),
        key: z.string().min(1).max(120),
        value: z.string().min(1).max(1000),
        confidence: z.number().min(0).max(1).optional(),
      }),
      outputSchema: saveUserMemoryOutputSchema,
      execute: async ({
        category,
        key,
        value,
        confidence = 1,
      }): Promise<z.infer<typeof saveUserMemoryOutputSchema>> => {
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
      outputSchema: proposeGoalDecompositionOutputSchema,
      execute: async (args): Promise<z.infer<typeof proposeGoalDecompositionOutputSchema>> => {
        await requireCanonicalDomainId(args.domainKey);
        return recordProposal(
          "decompose_goal",
          args.summary,
          {
            goalTitle: args.goalTitle,
            description: args.description,
            domainKey: args.domainKey,
            targetDate: args.targetDate,
            tasks: args.tasks,
          },
          { taskCount: args.tasks.length },
        );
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
      outputSchema: proposeDailyTimeBlocksOutputSchema,
      execute: async (args): Promise<z.infer<typeof proposeDailyTimeBlocksOutputSchema>> => {
        const suppliedDomainKeys = new Set<string>();
        for (const block of args.blocks) {
          if (block.domainKey !== undefined) {
            suppliedDomainKeys.add(block.domainKey);
          }
        }
        for (const domainKey of suppliedDomainKeys) {
          await requireCanonicalDomainId(domainKey);
        }
        return recordProposal(
          "time_block",
          args.summary,
          { date: args.date, blocks: args.blocks },
          { blockCount: args.blocks.length },
        );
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
      outputSchema: proposeGuiltFreeRescheduleOutputSchema,
      execute: async (args): Promise<z.infer<typeof proposeGuiltFreeRescheduleOutputSchema>> => {
        const itemIds = Array.from(new Set(args.updates.map((u) => u.itemId)));
        const referencedItems = await db.item.findMany({
          where: { id: { in: itemIds } },
          select: {
            id: true,
            hardDeadline: true,
            promisedTo: true,
            dueDate: true,
          },
        });
        const itemById = new Map(referencedItems.map((item) => [item.id, item]));
        const annotatedUpdates = args.updates.map((update) => {
          const existing = itemById.get(update.itemId);
          return {
            ...update,
            hardDeadline: existing?.hardDeadline ?? false,
            promisedTo: existing?.promisedTo ?? null,
            currentDueDate: toIsoOrNull(existing?.dueDate),
          };
        });

        return recordProposal(
          "reschedule",
          args.summary,
          { slipReason: args.slipReason, updates: annotatedUpdates },
          { rescheduleCount: annotatedUpdates.length },
        );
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
        currency: FINANCE_CURRENCY_ENUM.optional(),
        envelopeType: z.enum(ENVELOPE_TYPES).optional(),
      }),
      outputSchema: proposeBudgetUpdateOutputSchema,
      execute: async (args): Promise<z.infer<typeof proposeBudgetUpdateOutputSchema>> =>
        recordProposal("budget_update", args.summary, {
          month: args.month,
          category: args.category,
          limitAmount: args.limitAmount,
          currency: args.currency ?? defaultCurrency,
          envelopeType: args.envelopeType,
        }),
    }),
  };
}
