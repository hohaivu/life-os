import { z } from "zod";
import { isValidIanaTimezone } from "@/lib/ai/timezone";
import { MAX_FINANCE_DECIMAL_AMOUNT } from "@/lib/finance-commitments";
import { HHMM_REGEX } from "@/lib/notification-policy";

const ITEM_TYPE_VALUES = [
  "task",
  "note",
  "journal",
  "habit",
  "event",
  "finance",
  "contact",
  "idea",
  "goal",
  "document",
  "bookmark",
  "milestone",
  "routine",
  "symptom",
  "medication",
  "affirmation",
  "vision",
] as const;

const ITEM_STATUS_VALUES = ["inbox", "active", "done", "archived", "snoozed"] as const;
export const COMMITMENT_VALUES = ["idea", "want", "commit", "scheduled"] as const;
export const COMMITTED_STATES = ["commit", "scheduled"] as const;
export type CommitmentState = (typeof COMMITMENT_VALUES)[number];
const PROJECT_STATUS_VALUES = ["active", "paused", "completed", "archived"] as const;
export const CANONICAL_DOMAIN_ENUM = z.enum(["life", "work", "growth", "finance"]);
export const ITEM_STATUS_ENUM = z.enum(ITEM_STATUS_VALUES);
export const COMMITMENT_ENUM = z.enum(COMMITMENT_VALUES);
export const PROMISED_TO_SCHEMA = z.string().trim().max(120).nullable().optional();
export const PROJECT_STATUS_ENUM = z.enum(PROJECT_STATUS_VALUES);

export interface ObligationFields {
  commitment?: CommitmentState;
  hardDeadline?: boolean;
  promisedTo?: string | null;
}

export interface ObligationNormalizationInput extends ObligationFields {
  status?: string | null;
}

/**
 * Return true when a string is a valid `CommitmentState`.
 */
export function isCommitmentState(value: string | null | undefined): value is CommitmentState {
  return value === "idea" || value === "want" || value === "commit" || value === "scheduled";
}

/**
 * Return true when a commitment state represents an active commitment (`commit` or `scheduled`).
 */
export function isCommittedState(commitment: string | null | undefined): boolean {
  return commitment === "commit" || commitment === "scheduled";
}

/**
 * Return true when an item carries a real external deadline or a promise to another person.
 */
export function hasRealObligation(item: {
  hardDeadline?: boolean | null;
  promisedTo?: string | null;
}): boolean {
  return Boolean(item.hardDeadline) || Boolean(item.promisedTo?.trim());
}

/**
 * Enforce the obligation invariant (`idea`/`want` => `hardDeadline=false`, `promisedTo=null`),
 * promote `idea` -> `commit` when activating (`status === "active"`) without an explicit
 * `commitment`, trim `promisedTo` (blank strings become `null`), and omit untouched fields on
 * partial updates.
 */
export function normalizeObligationFields(
  data: ObligationNormalizationInput,
  existing?: { commitment?: string | null },
): ObligationFields {
  const promotedToCommit =
    data.commitment === undefined && data.status === "active" && existing?.commitment === "idea";
  const resolvedCommitment = data.commitment ?? (promotedToCommit ? "commit" : undefined);
  const effectiveCommitment = resolvedCommitment ?? existing?.commitment ?? "commit";
  const result: ObligationFields = {};

  if (resolvedCommitment !== undefined) {
    result.commitment = resolvedCommitment;
  }

  if (!isCommittedState(effectiveCommitment)) {
    result.hardDeadline = false;
    result.promisedTo = null;
    return result;
  }

  if (data.hardDeadline !== undefined) {
    result.hardDeadline = data.hardDeadline;
  }

  if (data.promisedTo !== undefined) {
    const trimmed = data.promisedTo?.trim() ?? "";
    result.promisedTo = trimmed.length > 0 ? trimmed : null;
  }

  return result;
}
export const FINANCE_CURRENCY_ENUM = z.enum(["VND", "USD"]);
export const FINANCE_TRANSACTION_KINDS = ["income", "expense", "transfer", "saving"] as const;
export type FinanceTransactionKind = (typeof FINANCE_TRANSACTION_KINDS)[number];
export const FINANCE_TRANSACTION_KIND_ENUM = z.enum(FINANCE_TRANSACTION_KINDS);

/**
 * Build a Zod enum covering the exact `FINANCE_TRANSACTION_KINDS` set in a consumer's
 * published wire order (e.g. MCP `logFinanceTransaction` preserves expense-first order).
 */
export function financeTransactionKindEnum<
  const T extends readonly [FinanceTransactionKind, ...FinanceTransactionKind[]],
>(order: Exclude<FinanceTransactionKind, T[number]> extends never ? T : never) {
  return z.enum(order as T);
}
export const SUBSCRIPTION_RECURRING_RULES = ["daily", "weekly", "monthly", "yearly"] as const;
export const SUBSCRIPTION_RECURRING_RULE_ENUM = z.enum(SUBSCRIPTION_RECURRING_RULES);
const FINANCE_RECURRING_RULE_VALUES = ["one-time", ...SUBSCRIPTION_RECURRING_RULES] as const;
export const FINANCE_RECURRING_RULE_ENUM = z.enum(FINANCE_RECURRING_RULE_VALUES);
const REVIEW_TYPE_VALUES = ["daily", "weekly", "monthly"] as const;
const REVIEW_STATUS_VALUES = ["pending", "in_progress", "completed"] as const;

const dateInputSchema = z.preprocess((val) => {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  if (val instanceof Date) return val;
  if (typeof val === "string") {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? val : parsed;
  }
  return val;
}, z.date().nullable().optional());

const requiredDateInputSchema = z.preprocess((val) => {
  if (val === undefined || val === null || val === "") return undefined;
  if (val instanceof Date) return val;
  if (typeof val === "string") {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? val : parsed;
  }
  return val;
}, z.date().optional());

const nullableIdSchema = z.preprocess(
  (val) => (val === "" ? null : val),
  z.string().min(1).nullable().optional(),
);

export const itemMetadataSchema = z.object({
  estimate: z.string().optional(),
  cadence: z.string().optional(),
  target: z.number().optional(),
  unit: z.string().optional(),
  streak: z.number().optional(),
  consistency7d: z.number().optional(),
  kind: z.string().optional(),
  amount: z.number().optional(),
  currency: z.string().optional(),
  recurring: z.string().optional(),
  subscription: z.boolean().optional(),
  current: z.number().optional(),
  total: z.number().optional(),
  months: z.number().optional(),
  paidCount: z.number().optional(),
  provider: z.string().nullable().optional(),
  author: z.string().optional(),
  medium: z.string().optional(),
  status: z.string().optional(),
  rating: z.number().optional(),
  currentPage: z.number().optional(),
  totalPages: z.number().optional(),
  url: z.string().optional(),
  relationship: z.string().optional(),
  birthday: z.string().optional(),
  lastContact: z.string().optional(),
  severity: z.number().optional(),
  dose: z.string().optional(),
  frequency: z.string().optional(),
  location: z.string().optional(),
  contactId: z.string().optional(),
  measure: z.string().optional(),
  category: z.string().optional(),
  mood: z.number().optional(),
});

export const createItemSchema = z.object({
  type: z.enum(ITEM_TYPE_VALUES),
  title: z.string().trim().min(1, "title is required").max(500),
  content: z.string().nullable().optional(),
  domainId: nullableIdSchema,
  projectId: nullableIdSchema,
  status: ITEM_STATUS_ENUM.optional(),
  commitment: COMMITMENT_ENUM.optional(),
  hardDeadline: z.boolean().optional(),
  promisedTo: PROMISED_TO_SCHEMA,
  priority: z.number().int().min(0).max(4).optional(),
  energy: z.number().int().min(0).max(3).optional(),
  startDate: dateInputSchema,
  dueDate: dateInputSchema,
  scheduledAt: dateInputSchema,
  completedAt: dateInputSchema,
  durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  timeBlockStart: dateInputSchema,
  timeBlockEnd: dateInputSchema,
  rescheduleCount: z.number().int().min(0).optional(),
  lastSlipReason: z.string().max(500).nullable().optional(),
  recurrenceRule: z.string().max(200).nullable().optional(),
  metadata: z.union([itemMetadataSchema, z.string()]).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1)).optional(),
});

export const updateItemSchema = createItemSchema.partial();

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(200),
  description: z.string().nullable().optional(),
  color: z.string().max(50).optional(),
  icon: z.string().max(50).nullable().optional(),
  domainId: nullableIdSchema,
  status: PROJECT_STATUS_ENUM.optional(),
  progress: z.number().int().min(0).max(100).optional(),
  startDate: dateInputSchema,
  targetDate: dateInputSchema,
  completedAt: dateInputSchema,
});

export const updateProjectSchema = createProjectSchema.partial();

export const createReviewSchema = z.object({
  type: z.enum(REVIEW_TYPE_VALUES),
  date: requiredDateInputSchema,
  status: z.enum(REVIEW_STATUS_VALUES).optional(),
  weekStart: dateInputSchema,
  weekEnd: dateInputSchema,
  wins: z.string().nullable().optional(),
  challenges: z.string().nullable().optional(),
  learnings: z.string().nullable().optional(),
  priorities: z
    .union([z.array(z.string()), z.string()])
    .nullable()
    .optional(),
  gratitude: z.string().nullable().optional(),
  mood: z.number().int().min(0).max(10).nullable().optional(),
  energy: z.number().int().min(0).max(10).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const updateReviewSchema = createReviewSchema.partial();

const hhmmSchema = z.string().regex(HHMM_REGEX, "Time must be in HH:mm format");

export const updateNotificationPrefsSchema = z
  .object({
    voluntary: z.boolean(),
    suggestion: z.boolean(),
    info: z.boolean(),
    quietMode: z.boolean(),
    quietHours: z.object({ start: hhmmSchema, end: hhmmSchema }).nullable(),
  })
  .partial();

export const updatePreferencesSchema = z.object({
  aiEnabled: z.boolean().optional(),
  aiSmartInbox: z.boolean().optional(),
  aiProvider: z
    .enum(["google", "openai", "anthropic", "openai-compatible", "z-ai-sdk", "custom"])
    .optional(),
  aiApiKey: z.string().optional(),
  aiBaseUrl: z.string().optional(),
  aiModel: z.string().optional(),
  qrLoginEnabled: z.boolean().optional(),
  notificationsEnabled: z.boolean().optional(),
  notifications: updateNotificationPrefsSchema.optional(),
  currency: FINANCE_CURRENCY_ENUM.optional(),
  timezone: z.string().max(100).refine(isValidIanaTimezone, "Invalid timezone").optional(),
  paydayDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  essentialsPerDay: z.number().min(0).max(MAX_FINANCE_DECIMAL_AMOUNT).optional(),
  minimumBuffer: z.number().min(0).max(MAX_FINANCE_DECIMAL_AMOUNT).optional(),
});

export const aiChatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  threadId: z.string().trim().min(1).max(120).optional(),
});

export const aiProposeSchema = z.object({
  type: z.enum(["plan_day", "reflow_slipped", "decompose_goal", "weekly_review"]),
  goalText: z.string().trim().max(1000).optional(),
  slipReason: z.string().trim().max(500).optional(),
});

const pendingActionPayloadEntrySchema = z.object({
  id: z.string().optional(),
  itemId: z.string().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  summary: z.string().optional(),
  content: z.string().nullable().optional(),
  type: z.string().optional(),
  status: z.string().optional(),
  domainKey: z.string().optional(),
  domainId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  priority: z.number().optional(),
  energy: z.number().optional(),
  timeBlockStart: z.string().nullable().optional(),
  timeBlockEnd: z.string().nullable().optional(),
  start: z.string().nullable().optional(),
  end: z.string().nullable().optional(),
  scheduledAt: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  newDueDate: z.string().nullable().optional(),
  currentDueDate: z.string().nullable().optional(),
  hardDeadline: z.boolean().optional(),
  promisedTo: z.string().nullable().optional(),
  durationMinutes: z.number().nullable().optional(),
  lastSlipReason: z.string().nullable().optional(),
  month: z.string().optional(),
  category: z.string().optional(),
  limitAmount: z.number().optional(),
  currency: z.string().optional(),
});

export const pendingActionPayloadSchema = z.object({
  title: z.string().optional(),
  goalTitle: z.string().optional(),
  projectName: z.string().optional(),
  description: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
  domainKey: z.string().optional(),
  domain: z.string().optional(),
  domainId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  status: z.string().optional(),
  priority: z.number().optional(),
  energy: z.number().optional(),
  date: z.string().nullable().optional(),
  targetDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  scheduledAt: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  timeBlockStart: z.string().nullable().optional(),
  timeBlockEnd: z.string().nullable().optional(),
  durationMinutes: z.number().nullable().optional(),
  itemId: z.string().optional(),
  kind: z.string().optional(),
  amount: z.number().optional(),
  limitAmount: z.number().optional(),
  currency: z.string().optional(),
  category: z.string().optional(),
  note: z.string().optional(),
  month: z.string().optional(),
  occurredAt: z.string().nullable().optional(),
  recurringRule: z.string().nullable().optional(),
  reason: z.string().optional(),
  slipReason: z.string().optional(),
  wins: z.string().nullable().optional(),
  challenges: z.string().nullable().optional(),
  learnings: z.string().nullable().optional(),
  gratitude: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  priorities: z
    .union([z.array(z.string()), z.string()])
    .nullable()
    .optional(),
  mood: z.number().nullable().optional(),
  energyLevel: z.number().nullable().optional(),
  blocks: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  timeBlocks: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  schedule: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  tasks: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  steps: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  items: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  subtasks: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  updates: z.array(z.union([pendingActionPayloadEntrySchema, z.string()])).optional(),
  budgets: z.array(pendingActionPayloadEntrySchema).optional(),
});

export const resolvePendingActionSchema = z.object({
  decision: z.enum(["approve", "reject", "edit"]),
  editedPayload: pendingActionPayloadSchema.optional(),
});

export const cleanSlateActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("apply"),
    snooze: z.array(z.string().min(1)).default([]),
    clearDate: z.array(z.string().min(1)).default([]),
    expireActions: z.array(z.string().min(1)).default([]),
  }),
  z.object({ action: z.literal("undo") }),
  z.object({ action: z.literal("dismiss") }),
]);

export type CleanSlateActionInput = z.infer<typeof cleanSlateActionSchema>;

export const createFinanceTransactionSchema = z.object({
  kind: FINANCE_TRANSACTION_KIND_ENUM,
  amount: z.coerce.number().positive(),
  currency: FINANCE_CURRENCY_ENUM.default("VND"),
  category: z.string().trim().min(1).max(80),
  note: z.string().trim().max(500).optional(),
  occurredAt: z.string().optional(),
  accountId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  recurringRule: FINANCE_RECURRING_RULE_ENUM.optional(),
});

export const updateFinanceTransactionSchema = createFinanceTransactionSchema.partial();

export const upsertFinanceBudgetSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  category: z.string().trim().min(1).max(80),
  limitAmount: z.coerce.number().nonnegative(),
  currency: FINANCE_CURRENCY_ENUM.default("VND"),
});

export const FINANCE_ACCOUNT_TYPES = ["cash", "bank", "credit", "savings", "debt"] as const;
export type FinanceAccountType = (typeof FINANCE_ACCOUNT_TYPES)[number];
export const FINANCE_ACCOUNT_TYPE_ENUM = z.enum(FINANCE_ACCOUNT_TYPES);

const financeAccountBaseSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: FINANCE_ACCOUNT_TYPE_ENUM,
  balance: z.coerce
    .number()
    .finite()
    .min(-MAX_FINANCE_DECIMAL_AMOUNT)
    .max(MAX_FINANCE_DECIMAL_AMOUNT),
  currency: FINANCE_CURRENCY_ENUM,
});

export const createFinanceAccountSchema = financeAccountBaseSchema.extend({
  balance: financeAccountBaseSchema.shape.balance.default(0),
  currency: FINANCE_CURRENCY_ENUM.default("VND"),
});

export const updateFinanceAccountSchema = financeAccountBaseSchema
  .partial()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "At least one account field must be provided",
  });

export const payInstallmentSchema = z.object({
  logTransaction: z.boolean().optional(),
  occurredAt: z.string().optional(),
  expectedPaidCount: z.number().int().min(0).optional(),
});

export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
export type AiChatInput = z.infer<typeof aiChatSchema>;
export type AiProposeInput = z.infer<typeof aiProposeSchema>;
export type ResolvePendingActionInput = z.infer<typeof resolvePendingActionSchema>;
export type CreateFinanceTransactionInput = z.infer<typeof createFinanceTransactionSchema>;
export type UpdateFinanceTransactionInput = z.infer<typeof updateFinanceTransactionSchema>;
export type UpsertFinanceBudgetInput = z.infer<typeof upsertFinanceBudgetSchema>;
export type CreateFinanceAccountInput = z.infer<typeof createFinanceAccountSchema>;
export type UpdateFinanceAccountInput = z.infer<typeof updateFinanceAccountSchema>;
export type PayInstallmentInput = z.infer<typeof payInstallmentSchema>;

export const createApiTokenSchema = z.object({ name: z.string().trim().min(1).max(80) });

const LINK_TYPE_VALUES = [
  "related",
  "blocks",
  "parent",
  "subtask",
  "references",
  "depends-on",
] as const;

export const quickCaptureSchema = z
  .object({
    title: z.string().trim().max(500).optional(),
    text: z.string().trim().max(500).optional(),
    type: z.enum(ITEM_TYPE_VALUES).optional(),
    commitment: COMMITMENT_ENUM.optional(),
    content: z.string().nullable().optional(),
    domainId: nullableIdSchema,
    projectId: nullableIdSchema,
    metadata: z.union([itemMetadataSchema, z.string()]).nullable().optional(),
  })
  .refine(
    (data) => Boolean((data.title && data.title.length > 0) || (data.text && data.text.length > 0)),
    { message: "title is required" },
  );

export const createTagSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(100),
  color: z.string().max(50).optional(),
});

export const toggleHabitLogSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date")
    .optional(),
  value: z.number().int().min(0).max(10000).optional(),
  note: z.string().max(500).nullable().optional(),
});

export const createLinkSchema = z.object({
  toId: z.string().trim().min(1, "toId is required"),
  type: z.enum(LINK_TYPE_VALUES).optional(),
  note: z.string().max(500).nullable().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const registerSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().trim().max(120).nullable().optional(),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
});

export const setup2faSchema = z.object({
  action: z.enum(["generate", "confirm"]).optional(),
  token: z.string().trim().min(1).optional(),
});

export const verify2faSchema = z.object({
  token: z.string().trim().min(1, "Verification code is required"),
});

export const qrLoginSchema = z.object({
  action: z.enum(["generate", "confirm"]).optional(),
  token: z.string().trim().min(1).optional(),
  email: z.string().trim().email().optional(),
  password: z.string().min(1).optional(),
});

export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;
export type QuickCaptureInput = z.infer<typeof quickCaptureSchema>;
export type CreateTagInput = z.infer<typeof createTagSchema>;
export type ToggleHabitLogInput = z.infer<typeof toggleHabitLogSchema>;
export type CreateLinkInput = z.infer<typeof createLinkSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type Setup2faInput = z.infer<typeof setup2faSchema>;
export type Verify2faInput = z.infer<typeof verify2faSchema>;
export type QrLoginInput = z.infer<typeof qrLoginSchema>;
