import { z } from "zod";

import { HABIT_LEVELS } from "@/lib/constants";

// Wire shapes of the core manager tools (tools.ts, reminder-tools.ts, focus-tools.ts, capture-tools.ts, practice-tools.ts). Dates are ISO strings.

export const getTodayContextOutputSchema = z.object({
  today: z.string(),
  timezone: z.string(),
  month: z.string(),
  activeTasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      content: z.string().nullable(),
      domain: z.string().nullable(),
      project: z.string().nullable(),
      priority: z.number(),
      energy: z.number(),
      durationMinutes: z.number().nullable(),
      dueDate: z.string().nullable(),
      timeBlockStart: z.string().nullable(),
      timeBlockEnd: z.string().nullable(),
      rescheduleCount: z.number(),
    }),
  ),
  todayTimeBlocks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      content: z.string().nullable(),
      energy: z.number(),
      start: z.string().nullable(),
      end: z.string().nullable(),
      durationMinutes: z.number().nullable(),
    }),
  ),
  overdueTasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      content: z.string().nullable(),
      domain: z.string().nullable(),
      energy: z.number(),
      dueDate: z.string().nullable(),
      durationMinutes: z.number().nullable(),
      rescheduleCount: z.number(),
      lastSlipReason: z.string().nullable(),
    }),
  ),
  habits: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      minLabel: z.string().nullable(),
      doneToday: z.boolean(),
      consistency7d: z.number(),
    }),
  ),
  activeProjects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      domain: z.string().nullable(),
      progress: z.number(),
      targetDate: z.string().nullable(),
    }),
  ),
  financeSummary: z.object({
    month: z.string(),
    currency: z.enum(["VND", "USD"]),
    totalIncome: z.number(),
    totalExpense: z.number(),
    totalSaving: z.number(),
    expenseByCategory: z.record(z.string(), z.number()),
    budgets: z.array(
      z.object({
        category: z.string(),
        limitAmount: z.number(),
        spent: z.number(),
        remaining: z.number(),
        currency: z.string(),
      }),
    ),
  }),
  memories: z.array(z.object({ category: z.string(), key: z.string(), value: z.string() })),
});

export const searchItemsOutputSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      title: z.string(),
      status: z.string(),
      domain: z.string().nullable(),
      project: z.string().nullable(),
      priority: z.number(),
      durationMinutes: z.number().nullable(),
      dueDate: z.string().nullable(),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      domain: z.string().nullable(),
      progress: z.number(),
    }),
  ),
});

export const quickCaptureItemOutputSchema = z.object({
  captured: z.literal(true),
  item: z.object({
    id: z.string(),
    title: z.string(),
    type: z.string(),
    status: z.string(),
    commitment: z.string(),
    hardDeadline: z.boolean(),
    promisedTo: z.string().nullable(),
    domain: z.string(),
    dueDate: z.string().nullable(),
  }),
});

export const completeTaskOutputSchema = z.object({
  completed: z.literal(true),
  id: z.string(),
  title: z.string(),
  completedAt: z.string().nullable(),
});

export const toggleHabitOutputSchema = z.object({
  itemId: z.string(),
  date: z.string(),
  logged: z.boolean(),
  level: z.enum(HABIT_LEVELS).nullable(),
  value: z.number(),
  consistency7d: z.number(),
});

export const saveUserMemoryOutputSchema = z.object({
  saved: z.literal(true),
  id: z.string(),
  category: z.string(),
  key: z.string(),
  value: z.string(),
});

export const proposalOutputSchema = z.object({
  pendingActionId: z.string(),
  status: z.string(),
  actionType: z.string(),
  summary: z.string(),
});

export const proposeGoalDecompositionOutputSchema = proposalOutputSchema.extend({
  taskCount: z.number(),
});

export const proposeDailyTimeBlocksOutputSchema = proposalOutputSchema.extend({
  blockCount: z.number(),
});

export const proposeGuiltFreeRescheduleOutputSchema = proposalOutputSchema.extend({
  rescheduleCount: z.number(),
});

export const proposeBudgetUpdateOutputSchema = proposalOutputSchema;

const reminderOutputSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  remindAt: z.string(),
  remindAtLocal: z.string(),
  sent: z.boolean(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
  item: z
    .object({ id: z.string(), title: z.string(), type: z.string(), status: z.string() })
    .optional(),
});

export const manageReminderOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    timezone: z.string(),
    count: z.number(),
    reminders: z.array(reminderOutputSchema),
  }),
  z.object({ action: z.literal("create"), timezone: z.string(), reminder: reminderOutputSchema }),
  z.object({ action: z.literal("delete"), deleted: z.literal(true), id: z.string() }),
]);

const suggestedTaskOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  dueDate: z.string().nullable(),
  durationMinutes: z.number().nullable(),
  rescheduleCount: z.number(),
  hardDeadline: z.boolean(),
  promisedTo: z.string().nullable(),
  domain: z.string().nullable(),
});

export const suggestNextTaskOutputSchema = z.object({
  main: suggestedTaskOutputSchema.nullable(),
  light: suggestedTaskOutputSchema.nullable(),
  intensity: z.enum(["normal", "light"]),
  note: z.string(),
  freeMinutes: z.number().int().nonnegative().nullable(),
  nextEvent: z.object({ id: z.string(), title: z.string(), startsAt: z.string() }).nullable(),
  energy: z.number().int().min(1).max(3).nullable(),
  energySource: z.enum(["input", "checkIn"]).nullable(),
});

const unstickFoundBaseOutputSchema = z.object({
  found: z.literal(true),
  item: z.object({
    id: z.string(),
    title: z.string(),
    dueDate: z.string().nullable(),
    durationMinutes: z.number().nullable(),
    rescheduleCount: z.number(),
    hardDeadline: z.boolean(),
    promisedTo: z.string().nullable(),
  }),
  stillWorthIt: z.literal(true).optional(),
});

// Not found, a diagnostic ask (no reason given), or a strategy (reason given). Two variants share
// found: true, so this is a plain union of objects rather than a discriminated union.
export const unstickMeOutputSchema = z.union([
  z.object({ found: z.literal(false) }),
  unstickFoundBaseOutputSchema.extend({
    ask: z.object({
      question: z.string(),
      options: z.array(z.object({ reason: z.string(), label: z.string() })),
    }),
  }),
  unstickFoundBaseOutputSchema.extend({
    strategy: z.object({
      reason: z.string(),
      instruction: z.string(),
      timeboxMinutes: z.number(),
      ifThen: z.string(),
    }),
  }),
]);

const cleanSlateItemOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  dueDate: z.string().nullable(),
  updatedAt: z.string(),
});

// Clean Slate DTOs from src/types/life-os.ts (CleanSlatePreviewDTO, apply and undo responses).
export const declareBacklogBankruptcyOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    idleDays: z.number().int(),
    offer: z.boolean(),
    awayDays: z.number(),
    snooze: z.array(cleanSlateItemOutputSchema),
    clearDate: z.array(cleanSlateItemOutputSchema),
    expireActions: z.array(
      z.object({
        id: z.string(),
        summary: z.string(),
        actionType: z.string(),
        createdAt: z.string(),
        expiresAt: z.string().nullable(),
      }),
    ),
    keep: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        dueDate: z.string().nullable(),
        hardDeadline: z.boolean(),
        promisedTo: z.string().nullable(),
      }),
    ),
  }),
  z.object({
    action: z.literal("apply"),
    idleDays: z.number().int(),
    applied: z.boolean(),
    snoozedCount: z.number(),
    clearedDateCount: z.number(),
    expiredActionsCount: z.number(),
  }),
  z.object({
    action: z.literal("undo"),
    undone: z.boolean(),
    restoredItems: z.number(),
    restoredActions: z.number(),
  }),
]);

const capturedTransactionsOutputSchema = z.array(
  z.object({
    id: z.string(),
    amount: z.number(),
    currency: z.literal("VND"),
    category: z.string(),
  }),
);

const needsConfirmOutputSchema = z.array(
  z.object({
    itemId: z.string(),
    text: z.string(),
    amountText: z.string(),
    guess: z.number().nullable(),
  }),
);

export const triageChaosOutputSchema = z.object({
  items: z.array(
    z.object({ id: z.string(), kind: z.enum(["task", "idea", "journal"]), title: z.string() }),
  ),
  transactions: capturedTransactionsOutputSchema,
  needsConfirm: needsConfirmOutputSchema,
});

export const logFrictionlessOutputSchema = z.object({
  checkIn: z
    .object({ id: z.string(), energy: z.number().int(), valence: z.number().int().nullable() })
    .nullable(),
  habits: z.array(z.object({ itemId: z.string(), title: z.string(), alreadyLogged: z.boolean() })),
  transactions: capturedTransactionsOutputSchema,
  needsConfirm: needsConfirmOutputSchema,
  noteItemId: z.string().nullable(),
});

// MCP-native `listPendingActions` (src/lib/mcp/server.ts queryPendingActions).
export const listPendingActionsOutputSchema = z.object({
  count: z.number(),
  note: z.string(),
  actions: z.array(
    z.object({
      id: z.string(),
      source: z.string(),
      actionType: z.string(),
      summary: z.string(),
      payload: z.json(), // PendingAction.payload is a Prisma Json column
      status: z.string(),
      expiresAt: z.string().nullable(),
      resolvedAt: z.string().nullable(),
      resolvedBy: z.string().nullable(),
      createdAt: z.string().nullable(),
    }),
  ),
});

export const logPracticeOutputSchema = z.union([
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    item: z.object({ id: z.string(), title: z.string() }),
    saved: z.boolean(),
    // Present only before a session (no line given).
    loop: z.array(z.string()).optional(),
    recent: z.array(z.object({ date: z.string(), note: z.string() })),
  }),
]);
