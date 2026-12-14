import type { Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { db } from "@/lib/db";
import {
  archiveTypedItem,
  buildContactMetadata,
  buildHabitMetadata,
  buildItemTextSearchOr,
  buildJournalMetadata,
  buildSymptomMetadata,
  completedAtForStatus,
  DOMAIN_ONLY_INCLUDE,
  DOMAIN_PROJECT_INCLUDE,
  findCanonicalDomainId,
  getEffectiveTimestampMs,
  getLocalAnchorUtcDate,
  parseIsoDateInput,
  requireTypedItem,
  resolveCanonicalDomainId,
  serializeContact,
  serializeHabit,
  serializeJournal,
  serializeSymptom,
  serializeTask,
  validateContactDateInput,
} from "@/lib/services/life";
import {
  CANONICAL_DOMAIN_ENUM,
  COMMITMENT_ENUM,
  hasRealObligation,
  ITEM_STATUS_ENUM,
  normalizeObligationFields,
  PROMISED_TO_SCHEMA,
} from "@/lib/validators";
import { formatDateKeyInTimezone } from "./timezone";
import {
  manageHabitOutputSchema,
  manageJournalOutputSchema,
  manageSymptomOutputSchema,
  manageContactOutputSchema,
  manageTaskOutputSchema,
} from "./output-schemas/life";

function dateToMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

function isDateChanged(
  incoming: Date | null | undefined,
  existing: Date | string | null | undefined,
): boolean {
  if (incoming === undefined) return false;
  return dateToMs(incoming) !== dateToMs(existing);
}

function guardObligationChange(
  item: {
    hardDeadline?: boolean | null;
    promisedTo?: string | null;
  },
  shouldGuard: boolean,
  confirmedByUser: boolean | undefined,
) {
  if (!shouldGuard || !hasRealObligation(item) || confirmedByUser === true) {
    return null;
  }
  const promised = item.promisedTo?.trim();
  const hasHard = Boolean(item.hardDeadline);
  const label =
    hasHard && promised
      ? `Đây là hạn thật / cam kết với ${promised}`
      : promised
        ? `Đây là cam kết với ${promised}`
        : "Đây là hạn thật";
  return {
    ok: false as const,
    needsConfirmation: true as const,
    message: `${label}. Hỏi người dùng trước khi dời.`,
  };
}

export function buildLifeTools(opts: { timezone: string }) {
  const { timezone } = opts;

  return {
    manageHabit: tool({
      description:
        "Create, list, update, or archive habits (including cadence, target, unit, and 7-day consistency). Use `toggleHabit` to log daily completions.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "update", "archive"]),
        habitId: z
          .string()
          .min(1)
          .optional()
          .describe("Existing habit Item ID (optional if title matches)"),
        title: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .optional()
          .describe("Habit title (required for create; lookup fallback or rename)"),
        newTitle: z.string().trim().min(1).max(300).optional().describe("New title on update"),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        projectId: z.string().min(1).nullable().optional(),
        cadence: z.enum(["daily", "weekly", "weekdays"]).optional(),
        target: z.number().positive().max(10000).optional(),
        unit: z.string().trim().max(40).optional(),
        minLabel: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('Minimum version of the habit, e.g. "1 trang"; "" clears it'),
        content: z.string().nullable().optional(),
        status: z.enum(["active", "snoozed", "archived"]).optional(),
        includeArchived: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: manageHabitOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageHabitOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "list") {
          const now = new Date();
          const { sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);
          const items = await db.item.findMany({
            where: {
              type: "habit",
              ...(args.includeArchived ? {} : { status: "active" }),
              ...(suppliedDomainId ? { domainId: suppliedDomainId } : {}),
            },
            include: {
              ...DOMAIN_PROJECT_INCLUDE,
              habitLogs: {
                where: { date: { gte: sevenDayWindowStartUtc } },
                orderBy: { date: "desc" },
              },
            },
            orderBy: { updatedAt: "desc" },
            take: args.limit ?? 30,
          });
          return {
            action: "list",
            count: items.length,
            habits: items.map((item) => serializeHabit(item, { timezone, now })),
          };
        }

        if (args.action === "create") {
          if (!args.title) {
            throw new Error("Creating a habit requires 'title'.");
          }
          const domainId = suppliedDomainId ?? (await findCanonicalDomainId("life"));
          const metadata = buildHabitMetadata({
            cadence: args.cadence,
            target: args.target,
            unit: args.unit,
            minLabel: args.minLabel,
          });
          const created = await db.item.create({
            data: {
              type: "habit",
              title: args.title,
              content: args.content ?? null,
              domainId,
              projectId: args.projectId ?? null,
              status: args.status ?? "active",
              metadata: JSON.stringify(metadata),
            },
            include: DOMAIN_PROJECT_INCLUDE,
          });
          return {
            action: "create",
            habit: serializeHabit(created),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem("habit", args.habitId, args.title);
          return {
            action: "archive",
            archived: true,
            habitId: archived.id,
            title: archived.title,
          };
        }

        // action === "update"
        const existing = await requireTypedItem(
          "habit",
          {
            id: args.habitId,
            title: args.title,
            includeArchived: true,
          },
          "Habit not found.",
        );

        const updateData: Prisma.ItemUncheckedUpdateInput = {};
        const nextTitle = args.newTitle ?? (args.habitId && args.title ? args.title : undefined);
        if (nextTitle !== undefined) updateData.title = nextTitle;
        if (args.content !== undefined) updateData.content = args.content;
        if (args.status !== undefined) updateData.status = args.status;
        if (args.projectId !== undefined) updateData.projectId = args.projectId;
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }
        if (
          args.cadence !== undefined ||
          args.target !== undefined ||
          args.unit !== undefined ||
          args.minLabel !== undefined
        ) {
          const existingMeta = parseItemMetadata(existing.metadata);
          updateData.metadata = JSON.stringify(
            buildHabitMetadata({
              cadence: args.cadence,
              target: args.target,
              unit: args.unit,
              minLabel: args.minLabel,
              existing: existingMeta ?? {},
            }),
          );
        }

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: DOMAIN_PROJECT_INCLUDE,
        });
        return {
          action: "update",
          habit: serializeHabit(updated),
        };
      },
    }),

    manageJournal: tool({
      description:
        "Create, list, read full content (`get`), update (or append to), or archive Journal entries with mood (1-5) and timestamp.",
      inputSchema: z.object({
        action: z.enum(["list", "get", "create", "update", "archive"]),
        journalId: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(500).optional(),
        newTitle: z.string().trim().min(1).max(500).optional(),
        content: z.string().nullable().optional(),
        appendContent: z
          .string()
          .min(1)
          .optional()
          .describe("Paragraph/text to append to existing journal content when action is 'update'"),
        mood: z.number().int().min(1).max(5).optional(),
        scheduledAt: z
          .string()
          .optional()
          .describe("ISO date/datetime for the journal entry; defaults to now on create"),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        projectId: z.string().min(1).nullable().optional(),
        query: z.string().optional(),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        includeContent: z.boolean().optional(),
        limit: z.number().int().min(1).max(30).optional(),
      }),
      outputSchema: manageJournalOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageJournalOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "list") {
          const fromDate = parseIsoDateInput(args.dateFrom, "dateFrom");
          const toDate = parseIsoDateInput(args.dateTo, "dateTo");
          const andClauses: Prisma.ItemWhereInput[] = [];
          const searchOr = buildItemTextSearchOr(args.query);
          if (searchOr) {
            andClauses.push({ OR: searchOr });
          }
          if (fromDate || toDate) {
            const dateRange: Prisma.DateTimeFilter = {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            };
            andClauses.push({
              OR: [{ scheduledAt: dateRange }, { scheduledAt: null, createdAt: dateRange }],
            });
          }
          const where: Prisma.ItemWhereInput = {
            type: "journal",
            status: { not: "archived" },
            ...(suppliedDomainId ? { domainId: suppliedDomainId } : {}),
            ...(andClauses.length > 0 ? { AND: andClauses } : {}),
          };

          const limit = args.limit ?? 10;
          const rows = await db.item.findMany({
            where,
            include: DOMAIN_PROJECT_INCLUDE,
            orderBy: { createdAt: "desc" },
          });

          const filtered = rows
            .filter((item) => {
              const ts = getEffectiveTimestampMs(item);
              if (fromDate && ts < fromDate.getTime()) return false;
              if (toDate && ts > toDate.getTime()) return false;
              return true;
            })
            .sort((a, b) => getEffectiveTimestampMs(b) - getEffectiveTimestampMs(a))
            .slice(0, limit);

          return {
            action: "list",
            count: filtered.length,
            entries: filtered.map((item) =>
              serializeJournal(item, { includeContent: args.includeContent === true }),
            ),
          };
        }

        if (args.action === "get") {
          const item = await requireTypedItem(
            "journal",
            {
              id: args.journalId,
              title: args.title,
              includeArchived: true,
              include: DOMAIN_PROJECT_INCLUDE,
            },
            "Journal entry not found.",
          );
          return {
            action: "get",
            entry: serializeJournal(item, { includeContent: true }),
          };
        }

        if (args.action === "create") {
          if (!args.title) {
            throw new Error("Creating a journal entry requires 'title'.");
          }
          const domainId = suppliedDomainId ?? (await findCanonicalDomainId("life"));
          const scheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt") ?? new Date();
          const metadata =
            args.mood !== undefined
              ? JSON.stringify(buildJournalMetadata({ mood: args.mood }))
              : null;

          const created = await db.item.create({
            data: {
              type: "journal",
              title: args.title,
              content: args.content ?? null,
              domainId,
              projectId: args.projectId ?? null,
              status: "active",
              scheduledAt,
              metadata,
            },
            include: DOMAIN_PROJECT_INCLUDE,
          });
          return {
            action: "create",
            entry: serializeJournal(created, { includeContent: true }),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem("journal", args.journalId, args.title);
          return {
            action: "archive",
            archived: true,
            journalId: archived.id,
            title: archived.title,
          };
        }

        // action === "update"
        const existing = await requireTypedItem(
          "journal",
          {
            id: args.journalId,
            title: args.title,
            includeArchived: true,
          },
          "Journal entry not found.",
        );

        const updateData: Prisma.ItemUncheckedUpdateInput = {};
        const nextTitle = args.newTitle ?? (args.journalId && args.title ? args.title : undefined);
        if (nextTitle !== undefined) updateData.title = nextTitle;
        if (args.appendContent !== undefined) {
          updateData.content = existing.content
            ? `${existing.content}\n\n${args.appendContent}`
            : args.appendContent;
        } else if (args.content !== undefined) {
          updateData.content = args.content;
        }
        if (args.scheduledAt !== undefined) {
          updateData.scheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt");
        }
        if (args.projectId !== undefined) updateData.projectId = args.projectId;
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }
        if (args.mood !== undefined) {
          const existingMeta = parseItemMetadata(existing.metadata);
          updateData.metadata = JSON.stringify(
            buildJournalMetadata({ mood: args.mood, existing: existingMeta ?? {} }),
          );
        }

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: DOMAIN_PROJECT_INCLUDE,
        });
        return {
          action: "update",
          entry: serializeJournal(updated, { includeContent: true }),
        };
      },
    }),

    manageSymptom: tool({
      description:
        "Log, list, update, or archive physical/health symptoms in Life with severity (1-5), notes, and timestamp.",
      inputSchema: z.object({
        action: z.enum(["list", "log", "update", "archive"]),
        symptomId: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(300).optional(),
        newTitle: z.string().trim().min(1).max(300).optional(),
        severity: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe("Severity scale 1 (mild) to 5 (severe)"),
        content: z
          .string()
          .nullable()
          .optional()
          .describe("Notes, triggers, duration, or remedies"),
        scheduledAt: z
          .string()
          .optional()
          .describe("ISO date/datetime when the symptom occurred; defaults to now on log"),
        status: z.enum(["active", "done", "archived"]).optional(),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        query: z.string().optional(),
        minSeverity: z.number().int().min(1).max(5).optional(),
        days: z.number().int().min(1).max(365).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: manageSymptomOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageSymptomOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "list") {
          const cutoffDate = args.days ? new Date(Date.now() - args.days * 86400_000) : null;
          const cutoffMs = cutoffDate ? cutoffDate.getTime() : null;
          const andClauses: Prisma.ItemWhereInput[] = [];
          const searchOr = buildItemTextSearchOr(args.query);
          if (searchOr) {
            andClauses.push({ OR: searchOr });
          }
          if (cutoffDate) {
            andClauses.push({
              OR: [
                { scheduledAt: { gte: cutoffDate } },
                { scheduledAt: null, createdAt: { gte: cutoffDate } },
              ],
            });
          }
          const where: Prisma.ItemWhereInput = {
            type: "symptom",
            status: { not: "archived" },
            ...(suppliedDomainId ? { domainId: suppliedDomainId } : {}),
            ...(andClauses.length > 0 ? { AND: andClauses } : {}),
          };

          const limit = args.limit ?? 30;
          const rows = await db.item.findMany({
            where,
            include: DOMAIN_ONLY_INCLUDE,
            orderBy: { createdAt: "desc" },
          });

          const symptoms = rows
            .map((item) => serializeSymptom(item))
            .filter((s, index) => {
              if (args.minSeverity && s.severity < args.minSeverity) return false;
              if (cutoffMs && getEffectiveTimestampMs(rows[index]) < cutoffMs) return false;
              return true;
            })
            .sort((a, b) => getEffectiveTimestampMs(b) - getEffectiveTimestampMs(a))
            .slice(0, limit);

          return {
            action: "list",
            count: symptoms.length,
            symptoms,
          };
        }

        if (args.action === "log") {
          if (!args.title) {
            throw new Error("Logging a symptom requires 'title'.");
          }
          const domainId = suppliedDomainId ?? (await findCanonicalDomainId("life"));
          const scheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt") ?? new Date();
          const metadata = buildSymptomMetadata({ severity: args.severity ?? 1 });

          const created = await db.item.create({
            data: {
              type: "symptom",
              title: args.title,
              content: args.content ?? null,
              domainId,
              status: args.status ?? "active",
              scheduledAt,
              metadata: JSON.stringify(metadata),
            },
            include: DOMAIN_ONLY_INCLUDE,
          });
          return {
            action: "log",
            symptom: serializeSymptom(created),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem("symptom", args.symptomId, args.title);
          return {
            action: "archive",
            archived: true,
            symptomId: archived.id,
            title: archived.title,
          };
        }

        // action === "update"
        const existing = await requireTypedItem(
          "symptom",
          {
            id: args.symptomId,
            title: args.title,
            includeArchived: true,
          },
          "Symptom not found.",
        );

        const updateData: Prisma.ItemUncheckedUpdateInput = {};
        const nextTitle = args.newTitle ?? (args.symptomId && args.title ? args.title : undefined);
        if (nextTitle !== undefined) updateData.title = nextTitle;
        if (args.content !== undefined) updateData.content = args.content;
        if (args.status !== undefined) updateData.status = args.status;
        if (args.scheduledAt !== undefined) {
          updateData.scheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt");
        }
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }
        if (args.severity !== undefined) {
          const existingMeta = parseItemMetadata(existing.metadata);
          updateData.metadata = JSON.stringify(
            buildSymptomMetadata({ severity: args.severity, existing: existingMeta ?? {} }),
          );
        }

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: DOMAIN_ONLY_INCLUDE,
        });
        return {
          action: "update",
          symptom: serializeSymptom(updated),
        };
      },
    }),

    manageContact: tool({
      description:
        "Create, list (including overdue reconnect follow-ups), update, log a recent interaction (`log_contact`), or archive personal Contacts in Life.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "update", "log_contact", "archive"]),
        contactId: z.string().min(1).optional(),
        name: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .optional()
          .describe(
            "Contact's name (required for create; lookup fallback or rename when contactId is provided)",
          ),
        newName: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .optional()
          .describe("New name when renaming a contact during update"),
        relationship: z
          .string()
          .trim()
          .max(80)
          .optional()
          .describe("e.g. close friend, friend, family, mentor, colleague, acquaintance"),
        birthday: z.string().trim().max(30).optional().describe("YYYY-MM-DD"),
        lastContact: z
          .string()
          .trim()
          .max(40)
          .optional()
          .describe("YYYY-MM-DD or ISO datetime of last interaction"),
        contactedAt: z
          .string()
          .trim()
          .max(40)
          .optional()
          .describe("Date of contact for log_contact; defaults to today in user timezone"),
        note: z
          .string()
          .trim()
          .max(1000)
          .optional()
          .describe("Interaction summary to append when action is 'log_contact'"),
        content: z.string().nullable().optional().describe("General notes about the contact"),
        query: z.string().optional(),
        onlyDue: z
          .boolean()
          .optional()
          .describe("When action is 'list', return only contacts overdue for follow-up"),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: manageContactOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageContactOutputSchema>> => {
        const now = new Date();

        if (args.action === "list") {
          const where: Prisma.ItemWhereInput = {
            type: "contact",
            status: { not: "archived" },
          };
          const searchOr = buildItemTextSearchOr(args.query);
          if (searchOr) {
            where.OR = searchOr;
          }

          const limit = args.limit ?? 30;
          const rows = await db.item.findMany({
            where,
            include: DOMAIN_ONLY_INCLUDE,
            orderBy: { updatedAt: "desc" },
          });

          const targetRel = args.relationship?.trim().toLowerCase();
          const allContacts = rows
            .map((item) => serializeContact(item, now))
            .filter((c) => {
              if (targetRel && (c.relationship ?? "").trim().toLowerCase() !== targetRel) {
                return false;
              }
              return true;
            })
            .sort((a, b) => b.daysSince - a.daysSince);

          const dueCount = allContacts.filter((c) => c.overdue).length;
          const contacts = (
            args.onlyDue ? allContacts.filter((c) => c.overdue) : allContacts
          ).slice(0, limit);

          return {
            action: "list",
            count: contacts.length,
            dueCount,
            contacts,
          };
        }

        if (args.action === "create") {
          if (!args.name) {
            throw new Error("Creating a contact requires 'name'.");
          }
          const validatedBirthday = validateContactDateInput(args.birthday, "birthday");
          const validatedLastContact = validateContactDateInput(args.lastContact, "lastContact");
          const domainId = await findCanonicalDomainId("life");
          const metadata = buildContactMetadata({
            relationship: args.relationship,
            birthday: validatedBirthday?.raw,
            lastContact: validatedLastContact?.raw,
          });
          const created = await db.item.create({
            data: {
              type: "contact",
              title: args.name,
              content: args.content ?? null,
              domainId,
              status: "active",
              metadata: JSON.stringify(metadata),
            },
            include: DOMAIN_ONLY_INCLUDE,
          });
          return {
            action: "create",
            contact: serializeContact(created, now),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem("contact", args.contactId, args.name);
          return {
            action: "archive",
            archived: true,
            contactId: archived.id,
            name: archived.title,
          };
        }

        if (args.action === "log_contact") {
          const loggedDate = validateContactDateInput(
            args.contactedAt !== undefined
              ? args.contactedAt
              : formatDateKeyInTimezone(now, timezone),
            "contactedAt",
          )!;
          const existing = await requireTypedItem(
            "contact",
            {
              id: args.contactId,
              title: args.name,
              includeArchived: true,
              include: DOMAIN_PROJECT_INCLUDE,
            },
            "Contact not found.",
          );
          const existingMeta = parseItemMetadata(existing.metadata);

          let existingLastMs: number | null = null;
          if (typeof existingMeta?.lastContact === "string" && existingMeta.lastContact.trim()) {
            try {
              existingLastMs = validateContactDateInput(
                existingMeta.lastContact,
                "lastContact",
              )!.timestampMs;
            } catch {
              const parsedFallback = Date.parse(existingMeta.lastContact);
              existingLastMs = Number.isNaN(parsedFallback) ? null : parsedFallback;
            }
          }

          const shouldUpdateLastContact =
            existingLastMs === null || loggedDate.timestampMs >= existingLastMs;
          const updateData: Prisma.ItemUncheckedUpdateInput = {};
          if (shouldUpdateLastContact) {
            const nextMeta = buildContactMetadata({
              lastContact: loggedDate.raw,
              existing: existingMeta ?? {},
            });
            updateData.metadata = JSON.stringify(nextMeta);
          }
          if (args.note?.trim()) {
            const logLine = `[${loggedDate.dateKey}] ${args.note.trim()}`;
            updateData.content = existing.content ? `${existing.content}\n${logLine}` : logLine;
          }

          if (Object.keys(updateData).length === 0) {
            return {
              action: "log_contact",
              contact: serializeContact(existing, now),
            };
          }

          const updated = await db.item.update({
            where: { id: existing.id },
            data: updateData,
            include: DOMAIN_ONLY_INCLUDE,
          });
          return {
            action: "log_contact",
            contact: serializeContact(updated, now),
          };
        }

        // action === "update"
        const validatedBirthday = validateContactDateInput(args.birthday, "birthday");
        const validatedLastContact = validateContactDateInput(args.lastContact, "lastContact");
        const existing = await requireTypedItem(
          "contact",
          {
            id: args.contactId,
            title: args.name,
            includeArchived: true,
          },
          "Contact not found.",
        );
        const existingMeta = parseItemMetadata(existing.metadata);
        const updateData: Prisma.ItemUncheckedUpdateInput = {};
        const nextName = args.newName ?? (args.contactId && args.name ? args.name : undefined);
        if (nextName !== undefined) updateData.title = nextName;
        if (args.content !== undefined) updateData.content = args.content;
        if (
          args.relationship !== undefined ||
          validatedBirthday !== undefined ||
          validatedLastContact !== undefined
        ) {
          updateData.metadata = JSON.stringify(
            buildContactMetadata({
              relationship: args.relationship,
              birthday: validatedBirthday?.raw,
              lastContact: validatedLastContact?.raw,
              existing: existingMeta ?? {},
            }),
          );
        }

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: DOMAIN_ONLY_INCLUDE,
        });
        return {
          action: "update",
          contact: serializeContact(updated, now),
        };
      },
    }),

    manageTask: tool({
      description:
        "Read full task details (`get`), create a task with full fields (energy, scheduledAt, timeBlock, commitment, hardDeadline, promisedTo, duration, priority), update task fields/status, reopen a completed task, or archive a task. Moving dates/time-blocks or archiving/snoozing an item with `hardDeadline` or `promisedTo` requires `confirmedByUser: true` after asking the user.",
      inputSchema: z.object({
        action: z.enum(["get", "create", "update", "reopen", "archive"]),
        taskId: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(500).optional(),
        newTitle: z.string().trim().min(1).max(500).optional(),
        content: z.string().nullable().optional(),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        projectId: z.string().min(1).nullable().optional(),
        status: ITEM_STATUS_ENUM.optional(),
        commitment: COMMITMENT_ENUM.optional().describe(
          "Commitment state: idea | want | commit | scheduled",
        ),
        hardDeadline: z.boolean().optional().describe("True only for a real external deadline"),
        promisedTo: PROMISED_TO_SCHEMA.describe(
          "Person name this task is promised to, or null to clear",
        ),
        confirmedByUser: z
          .boolean()
          .optional()
          .describe(
            "Must be true after asking the user before changing dates/time-blocks or archiving/snoozing an item with hardDeadline or promisedTo",
          ),
        priority: z.number().int().min(0).max(4).optional(),
        energy: z.number().int().min(0).max(3).optional(),
        durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
        dueDate: z.string().nullable().optional().describe("ISO date/datetime or null to clear"),
        scheduledAt: z
          .string()
          .nullable()
          .optional()
          .describe("ISO date/datetime or null to clear"),
        timeBlockStart: z.string().nullable().optional().describe("ISO datetime or null to clear"),
        timeBlockEnd: z.string().nullable().optional().describe("ISO datetime or null to clear"),
      }),
      outputSchema: manageTaskOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageTaskOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "get") {
          const item = await requireTypedItem(
            "task",
            {
              id: args.taskId,
              title: args.title,
              includeArchived: true,
              include: DOMAIN_PROJECT_INCLUDE,
            },
            "Task not found.",
          );
          return {
            action: "get",
            task: serializeTask(item),
          };
        }

        if (args.action === "create") {
          if (!args.title) {
            throw new Error("Creating a task requires 'title'.");
          }
          const domainId = suppliedDomainId ?? (await findCanonicalDomainId("life"));
          const dueDate = parseIsoDateInput(args.dueDate, "dueDate") ?? null;
          const scheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt") ?? null;
          const timeBlockStart = parseIsoDateInput(args.timeBlockStart, "timeBlockStart") ?? null;
          const timeBlockEnd = parseIsoDateInput(args.timeBlockEnd, "timeBlockEnd") ?? null;
          const status = args.status ?? "active";
          const obligation = normalizeObligationFields({
            commitment: args.commitment,
            hardDeadline: args.hardDeadline,
            promisedTo: args.promisedTo,
          });

          const created = await db.item.create({
            data: {
              type: "task",
              title: args.title,
              content: args.content ?? null,
              domainId,
              projectId: args.projectId ?? null,
              status,
              ...obligation,
              priority: args.priority ?? 1,
              energy: args.energy ?? 0,
              durationMinutes: args.durationMinutes ?? null,
              dueDate,
              scheduledAt,
              timeBlockStart,
              timeBlockEnd,
              completedAt: status === "done" ? new Date() : null,
            },
            include: DOMAIN_PROJECT_INCLUDE,
          });
          return {
            action: "create",
            task: serializeTask(created),
          };
        }

        if (args.action === "archive") {
          const existing = await requireTypedItem("task", {
            id: args.taskId,
            title: args.title,
          });
          const guardResult = guardObligationChange(existing, true, args.confirmedByUser);
          if (guardResult) {
            return guardResult;
          }
          await db.item.update({
            where: { id: existing.id },
            data: { status: "archived" },
          });
          return {
            action: "archive",
            archived: true,
            taskId: existing.id,
            title: existing.title,
          };
        }

        const existing = await requireTypedItem(
          "task",
          {
            id: args.taskId,
            title: args.title,
            includeArchived: true,
          },
          "Task not found.",
        );

        if (args.action === "reopen") {
          const reopened = await db.item.update({
            where: { id: existing.id },
            data: {
              status: "active",
              completedAt: null,
            },
            include: DOMAIN_PROJECT_INCLUDE,
          });
          return {
            action: "reopen",
            task: serializeTask(reopened),
          };
        }

        // action === "update"
        const nextDueDate = parseIsoDateInput(args.dueDate, "dueDate");
        const nextScheduledAt = parseIsoDateInput(args.scheduledAt, "scheduledAt");
        const nextTimeBlockStart = parseIsoDateInput(args.timeBlockStart, "timeBlockStart");
        const nextTimeBlockEnd = parseIsoDateInput(args.timeBlockEnd, "timeBlockEnd");

        const touchesProtectedSchedule =
          isDateChanged(nextDueDate, existing.dueDate) ||
          isDateChanged(nextScheduledAt, existing.scheduledAt) ||
          isDateChanged(nextTimeBlockStart, existing.timeBlockStart) ||
          isDateChanged(nextTimeBlockEnd, existing.timeBlockEnd);
        const shelvesItem = args.status === "archived" || args.status === "snoozed";

        const guardResult = guardObligationChange(
          existing,
          touchesProtectedSchedule || shelvesItem,
          args.confirmedByUser,
        );
        if (guardResult) {
          return guardResult;
        }

        const updateData: Prisma.ItemUncheckedUpdateInput = {};
        const nextTitle = args.newTitle ?? (args.taskId && args.title ? args.title : undefined);
        if (nextTitle !== undefined) updateData.title = nextTitle;
        if (args.content !== undefined) updateData.content = args.content;
        if (args.projectId !== undefined) updateData.projectId = args.projectId;
        if (args.priority !== undefined) updateData.priority = args.priority;
        if (args.energy !== undefined) updateData.energy = args.energy;
        if (args.durationMinutes !== undefined) updateData.durationMinutes = args.durationMinutes;
        if (nextDueDate !== undefined) updateData.dueDate = nextDueDate;
        if (nextScheduledAt !== undefined) updateData.scheduledAt = nextScheduledAt;
        if (nextTimeBlockStart !== undefined) updateData.timeBlockStart = nextTimeBlockStart;
        if (nextTimeBlockEnd !== undefined) updateData.timeBlockEnd = nextTimeBlockEnd;
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }
        if (args.status !== undefined) {
          updateData.status = args.status;
          const nextCompletedAt = completedAtForStatus(args.status, existing);
          if (nextCompletedAt !== undefined) {
            updateData.completedAt = nextCompletedAt;
          }
        }
        Object.assign(
          updateData,
          normalizeObligationFields(
            {
              status: args.status,
              commitment: args.commitment,
              hardDeadline: args.hardDeadline,
              promisedTo: args.promisedTo,
            },
            existing,
          ),
        );

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: DOMAIN_PROJECT_INCLUDE,
        });
        return {
          action: "update",
          task: serializeTask(updated),
        };
      },
    }),
  };
}
