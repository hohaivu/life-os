import { z } from "zod";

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
const PROJECT_STATUS_VALUES = ["active", "paused", "completed", "archived"] as const;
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

export const createItemSchema = z.object({
  type: z.enum(ITEM_TYPE_VALUES),
  title: z.string().trim().min(1, "title is required").max(500),
  content: z.string().nullable().optional(),
  domainId: nullableIdSchema,
  projectId: nullableIdSchema,
  status: z.enum(ITEM_STATUS_VALUES).optional(),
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
  metadata: z.union([z.record(z.string(), z.unknown()), z.string()]).nullable().optional(),
  tagNames: z.array(z.string().trim().min(1)).optional(),
});

export const updateItemSchema = createItemSchema.partial();

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(200),
  description: z.string().nullable().optional(),
  color: z.string().max(50).optional(),
  icon: z.string().max(50).nullable().optional(),
  domainId: nullableIdSchema,
  status: z.enum(PROJECT_STATUS_VALUES).optional(),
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
  priorities: z.union([z.array(z.string()), z.string()]).nullable().optional(),
  gratitude: z.string().nullable().optional(),
  mood: z.number().int().min(0).max(10).nullable().optional(),
  energy: z.number().int().min(0).max(10).nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const updateReviewSchema = createReviewSchema.partial();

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
  currency: z.enum(["VND", "USD"]).optional(),
  timezone: z.string().max(100).optional(),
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

export const resolvePendingActionSchema = z.object({
  decision: z.enum(["approve", "reject", "edit"]),
  editedPayload: z.record(z.string(), z.unknown()).optional(),
});

export const createFinanceTransactionSchema = z.object({
  kind: z.enum(["income", "expense", "transfer", "saving"]),
  amount: z.coerce.number().positive(),
  currency: z.enum(["VND", "USD"]).default("VND"),
  category: z.string().trim().min(1).max(80),
  note: z.string().trim().max(500).optional(),
  occurredAt: z.string().optional(),
  accountId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  recurringRule: z.enum(["one-time", "daily", "weekly", "monthly", "yearly"]).optional(),
});

export const updateFinanceTransactionSchema = createFinanceTransactionSchema.partial();

export const upsertFinanceBudgetSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  category: z.string().trim().min(1).max(80),
  limitAmount: z.coerce.number().nonnegative(),
  currency: z.enum(["VND", "USD"]).default("VND"),
});

export const createFinanceAccountSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(["cash", "bank", "credit", "savings", "debt"]),
  balance: z.coerce.number().default(0),
  currency: z.enum(["VND", "USD"]).default("VND"),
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
    content: z.string().nullable().optional(),
    domainId: nullableIdSchema,
    projectId: nullableIdSchema,
    metadata: z.union([z.record(z.string(), z.unknown()), z.string()]).nullable().optional(),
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
  date: z.string().optional(),
  value: z.number().int().min(0).max(10000).optional(),
  note: z.string().max(500).nullable().optional(),
});

export const createLinkSchema = z.object({
  toId: z.string().trim().min(1, "toId is required"),
  type: z.enum(LINK_TYPE_VALUES).optional(),
  note: z.string().max(500).nullable().optional(),
});

export const backupPayloadSchema = z.object({
  version: z.number().int().positive(),
  exportedAt: z.string().optional(),
  domains: z.array(z.record(z.string(), z.unknown())).optional(),
  tags: z.array(z.record(z.string(), z.unknown())).optional(),
  projects: z.array(z.record(z.string(), z.unknown())).optional(),
  items: z.array(z.record(z.string(), z.unknown())).optional(),
  links: z.array(z.record(z.string(), z.unknown())).optional(),
  reviews: z.array(z.record(z.string(), z.unknown())).optional(),
  habitLogs: z.array(z.record(z.string(), z.unknown())).optional(),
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
export type BackupPayloadInput = z.infer<typeof backupPayloadSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type Setup2faInput = z.infer<typeof setup2faSchema>;
export type Verify2faInput = z.infer<typeof verify2faSchema>;
export type QrLoginInput = z.infer<typeof qrLoginSchema>;
