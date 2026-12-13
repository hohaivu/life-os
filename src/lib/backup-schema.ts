import { z } from "zod";

const backupDateSchema = z
  .union([z.string().min(1), z.date()])
  .refine((value) => !Number.isNaN(new Date(value).getTime()), { message: "Invalid date" });
const backupNullableDateSchema = backupDateSchema.nullable().optional();
const backupDecimalSchema = z.union([z.string(), z.number()]);
const backupJsonSchema = z.json();

export type BackupJsonValue = z.infer<typeof backupJsonSchema>;

export const backupDomainSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  color: z.string().optional(),
  accent: z.string().nullable().optional(),
  order: z.number().int().optional(),
  createdAt: backupDateSchema.optional(),
});

export const backupTagSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().optional(),
  createdAt: backupDateSchema.optional(),
});

export const backupProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  color: z.string().optional(),
  icon: z.string().nullable().optional(),
  domainId: z.string().nullable().optional(),
  status: z.string().optional(),
  progress: z.number().int().optional(),
  startDate: backupNullableDateSchema,
  targetDate: backupNullableDateSchema,
  completedAt: backupNullableDateSchema,
  createdAt: backupDateSchema.optional(),
  updatedAt: backupDateSchema.optional(),
});

export const backupItemSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  title: z.string(),
  content: z.string().nullable().optional(),
  domainId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  status: z.string().optional(),
  priority: z.number().int().optional(),
  energy: z.number().int().optional(),
  startDate: backupNullableDateSchema,
  dueDate: backupNullableDateSchema,
  scheduledAt: backupNullableDateSchema,
  completedAt: backupNullableDateSchema,
  durationMinutes: z.number().int().nullable().optional(),
  timeBlockStart: backupNullableDateSchema,
  timeBlockEnd: backupNullableDateSchema,
  rescheduleCount: z.number().int().optional(),
  lastSlipReason: z.string().nullable().optional(),
  recurrenceRule: z.string().nullable().optional(),
  externalEventId: z.string().nullable().optional(),
  externalCalendarId: z.string().nullable().optional(),
  externalEtag: z.string().nullable().optional(),
  metadata: z.string().nullable().optional(),
  createdAt: backupDateSchema.optional(),
  updatedAt: backupDateSchema.optional(),
});

export const backupLinkSchema = z.object({
  id: z.string().min(1),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  type: z.string().optional(),
  note: z.string().nullable().optional(),
  createdAt: backupDateSchema.optional(),
});

export const backupReviewSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  date: backupDateSchema,
  status: z.string().optional(),
  weekStart: backupNullableDateSchema,
  weekEnd: backupNullableDateSchema,
  wins: z.string().nullable().optional(),
  challenges: z.string().nullable().optional(),
  learnings: z.string().nullable().optional(),
  priorities: z.string().nullable().optional(),
  gratitude: z.string().nullable().optional(),
  mood: z.number().int().nullable().optional(),
  energy: z.number().int().nullable().optional(),
  notes: z.string().nullable().optional(),
  createdAt: backupDateSchema.optional(),
  updatedAt: backupDateSchema.optional(),
});

export const backupHabitLogSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  date: backupDateSchema,
  value: z.number().int().optional(),
  note: z.string().nullable().optional(),
  createdAt: backupDateSchema.optional(),
});

export const backupTagOnItemSchema = z.object({
  itemId: z.string().min(1),
  tagId: z.string().min(1),
});

export const backupReviewItemSchema = z.object({
  reviewId: z.string().min(1),
  itemId: z.string().min(1),
  note: z.string().nullable().optional(),
});

export const backupReminderSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  remindAt: backupDateSchema,
  type: z.string().optional(),
  channel: z.string().optional(),
  sent: z.boolean().optional(),
  sentAt: backupNullableDateSchema,
  createdAt: backupDateSchema,
});

export const backupFinanceAccountSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  balance: backupDecimalSchema.optional(),
  currency: z.string().optional(),
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});

export const backupFinanceBudgetSchema = z.object({
  id: z.string().min(1),
  month: z.string().min(1),
  category: z.string().min(1),
  limitAmount: backupDecimalSchema,
  currency: z.string().optional(),
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});

export const backupFinanceTransactionSchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  amount: backupDecimalSchema,
  currency: z.string().optional(),
  category: z.string(),
  note: z.string().nullable().optional(),
  occurredAt: backupDateSchema,
  accountId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  recurringRule: z.string().nullable().optional(),
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});

export const backupUserMemorySchema = z.object({
  id: z.string().min(1),
  category: z.string(),
  key: z.string(),
  value: z.string(),
  confidence: z.number().optional(),
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});

export const backupPendingActionSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  channelRef: backupJsonSchema.nullable().optional(),
  actionType: z.string().min(1),
  summary: z.string(),
  payload: backupJsonSchema,
  status: z.string().optional(),
  expiresAt: backupNullableDateSchema,
  resolvedAt: backupNullableDateSchema,
  resolvedBy: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});

export const backupAgentMessageSchema = z.object({
  id: z.string().min(1),
  channel: z.string().min(1),
  threadId: z.string().min(1),
  role: z.string().min(1),
  content: z.string(),
  toolCalls: backupJsonSchema.nullable().optional(),
  createdAt: backupDateSchema,
});

const backupV2DomainSchema = backupDomainSchema.extend({ createdAt: backupDateSchema });
const backupV2TagSchema = backupTagSchema.extend({ createdAt: backupDateSchema });
const backupV2ProjectSchema = backupProjectSchema.extend({
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});
const backupV2ItemSchema = backupItemSchema.extend({
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});
const backupV2LinkSchema = backupLinkSchema.extend({ createdAt: backupDateSchema });
const backupV2ReviewSchema = backupReviewSchema.extend({
  createdAt: backupDateSchema,
  updatedAt: backupDateSchema,
});
const backupV2HabitLogSchema = backupHabitLogSchema.extend({ createdAt: backupDateSchema });

export const backupV1PayloadSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().optional(),
  domains: z.array(backupDomainSchema).optional(),
  tags: z.array(backupTagSchema).optional(),
  projects: z.array(backupProjectSchema).optional(),
  items: z.array(backupItemSchema).optional(),
  links: z.array(backupLinkSchema).optional(),
  reviews: z.array(backupReviewSchema).optional(),
  habitLogs: z.array(backupHabitLogSchema).optional(),
});

export const backupV2PayloadSchema = z.object({
  version: z.number().int().min(2),
  exportedAt: z.string().optional(),
  domains: z.array(backupV2DomainSchema).optional(),
  tags: z.array(backupV2TagSchema).optional(),
  projects: z.array(backupV2ProjectSchema).optional(),
  items: z.array(backupV2ItemSchema).optional(),
  links: z.array(backupV2LinkSchema).optional(),
  reviews: z.array(backupV2ReviewSchema).optional(),
  habitLogs: z.array(backupV2HabitLogSchema).optional(),
  tagOnItems: z.array(backupTagOnItemSchema).optional(),
  reviewItems: z.array(backupReviewItemSchema).optional(),
  reminders: z.array(backupReminderSchema).optional(),
  financeAccounts: z.array(backupFinanceAccountSchema).optional(),
  financeBudgets: z.array(backupFinanceBudgetSchema).optional(),
  financeTransactions: z.array(backupFinanceTransactionSchema).optional(),
  userMemories: z.array(backupUserMemorySchema).optional(),
  pendingActions: z.array(backupPendingActionSchema).optional(),
  agentMessages: z.array(backupAgentMessageSchema).optional(),
});

export const backupPayloadSchema = z.union([backupV1PayloadSchema, backupV2PayloadSchema]);

export type BackupV1PayloadInput = z.infer<typeof backupV1PayloadSchema>;
export type BackupV2PayloadInput = z.infer<typeof backupV2PayloadSchema>;
export type BackupPayloadInput = z.infer<typeof backupPayloadSchema>;
