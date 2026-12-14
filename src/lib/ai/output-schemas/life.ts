import { z } from "zod";

import { HABIT_LEVELS } from "@/lib/constants";

// One schema per serializer in src/lib/services/life.ts; dates are ISO strings on the wire.

const habitOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  domain: z.string().nullable(),
  project: z.string().nullable(),
  content: z.string().nullable(),
  cadence: z.string(),
  target: z.number(),
  unit: z.string().nullable(),
  minLabel: z.string().nullable(),
  // Present only when habit logs were loaded (list action).
  doneToday: z.boolean().optional(),
  momentum7d: z.array(z.enum(HABIT_LEVELS).nullable()).optional(),
  consistency7d: z.number().optional(),
  recentLogs: z
    .array(
      z.object({
        date: z.string().nullable(),
        value: z.number(),
        note: z.string().nullable(),
        level: z.enum(HABIT_LEVELS),
      }),
    )
    .optional(),
});

const journalOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  domain: z.string().nullable(),
  project: z.string().nullable(),
  mood: z.number().nullable(),
  scheduledAt: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  wordCount: z.number(),
  contentPreview: z.string().nullable(),
  content: z.string().nullable().optional(),
});

const symptomOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  domain: z.string().nullable(),
  severity: z.number(),
  content: z.string().nullable(),
  scheduledAt: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

const contactOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  domain: z.string().nullable(),
  relationship: z.string().nullable(),
  birthday: z.string().nullable(),
  lastContact: z.string().nullable(),
  cadenceDays: z.number(),
  daysSince: z.number(),
  overdue: z.boolean(),
  dueIn: z.number(),
  content: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

const itemBaseOutputShape = {
  id: z.string(),
  title: z.string(),
  status: z.string(),
  domain: z.string().nullable(),
  content: z.string().nullable(),
  priority: z.number(),
  dueDate: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
};

const itemOutputSchema = z.object({
  ...itemBaseOutputShape,
  type: z.string(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  startDate: z.string().nullable(),
  tags: z.array(z.string()),
  // Free JSON: the item's stored metadata column, parsed as an object.
  metadata: z.record(z.string(), z.unknown()).nullable(),
});

const taskOutputSchema = z.object({
  ...itemBaseOutputShape,
  project: z.string().nullable(),
  commitment: z.string(),
  hardDeadline: z.boolean(),
  promisedTo: z.string().nullable(),
  energy: z.number(),
  durationMinutes: z.number().nullable(),
  scheduledAt: z.string().nullable(),
  timeBlockStart: z.string().nullable(),
  timeBlockEnd: z.string().nullable(),
  rescheduleCount: z.number(),
  lastSlipReason: z.string().nullable(),
});

const projectSummaryOutputShape = {
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  domain: z.string().nullable(),
  status: z.string(),
  progress: z.number(),
  itemCount: z.number(),
  targetDate: z.string().nullable(),
};

const projectSummaryOutputSchema = z.object(projectSummaryOutputShape);

const projectOutputSchema = z.object({
  ...projectSummaryOutputShape,
  color: z.string(),
  icon: z.string().nullable(),
  startDate: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

// Tool outputs.

export const manageHabitOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), count: z.number(), habits: z.array(habitOutputSchema) }),
  z.object({ action: z.literal("create"), habit: habitOutputSchema }),
  z.object({ action: z.literal("update"), habit: habitOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    habitId: z.string(),
    title: z.string(),
  }),
]);

export const manageJournalOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), count: z.number(), entries: z.array(journalOutputSchema) }),
  z.object({ action: z.literal("get"), entry: journalOutputSchema }),
  z.object({ action: z.literal("create"), entry: journalOutputSchema }),
  z.object({ action: z.literal("update"), entry: journalOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    journalId: z.string(),
    title: z.string(),
  }),
]);

export const manageSymptomOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    count: z.number(),
    symptoms: z.array(symptomOutputSchema),
  }),
  z.object({ action: z.literal("log"), symptom: symptomOutputSchema }),
  z.object({ action: z.literal("update"), symptom: symptomOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    symptomId: z.string(),
    title: z.string(),
  }),
]);

export const manageContactOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    count: z.number(),
    dueCount: z.number(),
    contacts: z.array(contactOutputSchema),
  }),
  z.object({ action: z.literal("create"), contact: contactOutputSchema }),
  z.object({ action: z.literal("update"), contact: contactOutputSchema }),
  z.object({ action: z.literal("log_contact"), contact: contactOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    contactId: z.string(),
    name: z.string(),
  }),
]);

// manageTask returns this (no `action` key) when an obligation guard blocks archive/update.
const taskNeedsConfirmationOutputSchema = z.object({
  ok: z.literal(false),
  needsConfirmation: z.literal(true),
  message: z.string(),
});

export const manageTaskOutputSchema = z.union([
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("get"), task: taskOutputSchema }),
    z.object({ action: z.literal("create"), task: taskOutputSchema }),
    z.object({ action: z.literal("update"), task: taskOutputSchema }),
    z.object({ action: z.literal("reopen"), task: taskOutputSchema }),
    z.object({
      action: z.literal("archive"),
      archived: z.literal(true),
      taskId: z.string(),
      title: z.string(),
    }),
  ]),
  taskNeedsConfirmationOutputSchema,
]);

export const manageItemOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), item: itemOutputSchema }),
  z.object({ action: z.literal("create"), item: itemOutputSchema }),
  z.object({ action: z.literal("update"), item: itemOutputSchema }),
  z.object({ action: z.literal("complete"), item: itemOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    itemId: z.string(),
    title: z.string(),
  }),
]);

export const manageProjectOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), project: projectOutputSchema }),
  z.object({ action: z.literal("create"), project: projectOutputSchema }),
  z.object({ action: z.literal("update"), project: projectOutputSchema }),
]);

// MCP-native `listGoalsAndProjects` (src/lib/mcp/server.ts queryGoalsAndProjects).
export const listGoalsAndProjectsOutputSchema = z.object({
  counts: z.object({ projects: z.number(), goals: z.number() }),
  projects: z.array(projectSummaryOutputSchema),
  goals: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      content: z.string().nullable(),
      domain: z.string().nullable(),
      project: z.string().nullable(),
      priority: z.number(),
      dueDate: z.string().nullable(),
    }),
  ),
});

export const recallLearningOutputSchema = z.object({
  question: z.string(),
  notes: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      type: z.string(),
      takeaway: z.string().nullable(),
    }),
  ),
});
