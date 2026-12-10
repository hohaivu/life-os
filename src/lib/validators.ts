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
  aiProvider: z.enum(["z-ai-sdk", "openai-compatible", "custom"]).optional(),
  aiApiKey: z.string().optional(),
  aiBaseUrl: z.string().optional(),
  aiModel: z.string().optional(),
  qrLoginEnabled: z.boolean().optional(),
  notificationsEnabled: z.boolean().optional(),
  currency: z.enum(["VND", "USD"]).optional(),
  timezone: z.string().max(100).optional(),
});

export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
