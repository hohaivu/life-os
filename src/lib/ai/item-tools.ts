import type { Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { parseItemMetadata } from "@/lib/api";
import { ITEM_TYPE_MAP } from "@/lib/constants";
import { db } from "@/lib/db";
import {
  archiveTypedItem,
  buildItemTagsCreate,
  buildItemTextSearchOr,
  buildItemTagsReplace,
  completedAtForStatus,
  findProject,
  ITEM_DETAIL_INCLUDE,
  normalizeTagNames,
  parseIsoDateInput,
  PROJECT_DETAIL_INCLUDE,
  requireTypedItem,
  resolveCanonicalDomainId,
  serializeItem,
  serializeProject,
} from "@/lib/services/life";
import { CANONICAL_DOMAIN_ENUM, ITEM_STATUS_ENUM, PROJECT_STATUS_ENUM } from "@/lib/validators";
import {
  manageItemOutputSchema,
  manageProjectOutputSchema,
  recallLearningOutputSchema,
} from "./output-schemas/life";

// Fixed retrieval-practice prompt (report §6.4).
const RECALL_QUESTION = "Không nhìn lại bài, bạn còn nhớ ý nào dùng được cho việc hiện tại?";
const RECALL_TAKEAWAY_MAX = 280;

const MANAGED_ITEM_TYPES = ["goal", "milestone", "note", "idea", "bookmark"] as const;
type ManagedItemType = (typeof MANAGED_ITEM_TYPES)[number];

const MANAGED_ITEM_TYPE_ENUM = z.enum(MANAGED_ITEM_TYPES);
const BOOKMARK_MEDIUM_ENUM = z.enum(["book", "article", "course", "movie", "video", "podcast"]);
const BOOKMARK_STATUS_ENUM = z.enum(["queued", "reading", "finished"]);

const GOAL_METADATA_SHAPE = {
  measure: z.string().optional().describe("Goal measure/target description (goal only)"),
};

const BOOKMARK_METADATA_SHAPE = {
  author: z.string().optional().describe("Author or creator (bookmark only)"),
  url: z.string().optional().describe("Resource URL (bookmark only)"),
  medium: BOOKMARK_MEDIUM_ENUM.optional().describe("Bookmark medium (bookmark only)"),
  status: BOOKMARK_STATUS_ENUM.optional().describe("Bookmark reading status (bookmark only)"),
  rating: z.number().int().min(0).max(5).optional().describe("Bookmark rating 0-5 (bookmark only)"),
  currentPage: z.number().int().min(0).optional().describe("Current page >= 0 (bookmark only)"),
  totalPages: z.number().int().min(0).optional().describe("Total pages >= 0 (bookmark only)"),
};

const ALLOWED_METADATA_KEYS: Partial<Record<ManagedItemType, ReadonlySet<string>>> = {
  goal: new Set(Object.keys(GOAL_METADATA_SHAPE)),
  bookmark: new Set(Object.keys(BOOKMARK_METADATA_SHAPE)),
};

const ITEM_METADATA_INPUT_SCHEMA = z
  .object({
    ...GOAL_METADATA_SHAPE,
    ...BOOKMARK_METADATA_SHAPE,
  })
  .strict()
  .optional();

function validateMetadataForType(
  type: ManagedItemType,
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  const allowed = ALLOWED_METADATA_KEYS[type];
  const cleaned: Record<string, unknown> = {};
  let hasKeys = false;
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue;
    if (!allowed?.has(key)) {
      throw new Error(`metadata.${key} is not valid for ${type}`);
    }
    cleaned[key] = value;
    hasKeys = true;
  }
  return hasKeys ? cleaned : undefined;
}

/**
 * Build AI/MCP item and project management tools (goals, milestones, notes, ideas, bookmarks, and projects).
 */
export function buildItemTools() {
  return {
    manageItem: tool({
      description:
        "Read full details (`get`), create, update, complete (`milestone` only), or archive (soft-delete, reversible via `update` with status `active`) items of type `goal`, `milestone`, `note`, `idea`, or `bookmark`, including content, dates, tags, and type-specific metadata. When the owner no longer wants a goal, `archive` it without asking why, tell them it can come back any time (`update` with status `active`), and never call it a failure.",
      inputSchema: z.object({
        action: z.enum(["get", "create", "update", "complete", "archive"]),
        type: MANAGED_ITEM_TYPE_ENUM,
        itemId: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(500).optional(),
        newTitle: z.string().trim().min(1).max(500).optional(),
        content: z.string().nullable().optional(),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        projectId: z.string().min(1).nullable().optional(),
        status: ITEM_STATUS_ENUM.optional(),
        priority: z.number().int().min(0).max(4).optional(),
        dueDate: z.string().nullable().optional().describe("ISO date/datetime or null to clear"),
        startDate: z.string().nullable().optional().describe("ISO date/datetime or null to clear"),
        tags: z
          .array(z.string())
          .optional()
          .describe("Tag names; replaces the full tag set on update (pass [] to clear)"),
        metadata: ITEM_METADATA_INPUT_SCHEMA,
      }),
      outputSchema: manageItemOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageItemOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "get") {
          const item = await requireTypedItem(args.type, {
            id: args.itemId,
            title: args.title,
            includeArchived: true,
            include: ITEM_DETAIL_INCLUDE,
          });
          return {
            action: "get",
            item: serializeItem(item),
          };
        }

        if (args.action === "create") {
          const trimmedTitle = args.title?.trim();
          if (!trimmedTitle) {
            throw new Error(`Creating a ${args.type} requires 'title'.`);
          }
          const cleanedMeta = validateMetadataForType(args.type, args.metadata);
          const dueDate = parseIsoDateInput(args.dueDate, "dueDate") ?? null;
          const startDate = parseIsoDateInput(args.startDate, "startDate") ?? null;
          const status = args.status ?? "active";
          const tagsCreate = buildItemTagsCreate(
            args.tags ? normalizeTagNames(args.tags) : undefined,
          );

          const created = await db.item.create({
            data: {
              type: args.type,
              title: trimmedTitle,
              content: args.content ?? null,
              domainId: suppliedDomainId,
              projectId: args.projectId ?? null,
              status,
              priority: args.priority ?? 1,
              dueDate,
              startDate,
              completedAt: status === "done" ? new Date() : null,
              ...(cleanedMeta ? { metadata: JSON.stringify(cleanedMeta) } : {}),
              ...(tagsCreate ? { tags: tagsCreate } : {}),
            },
            include: ITEM_DETAIL_INCLUDE,
          });

          return {
            action: "create",
            item: serializeItem(created),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem(args.type, args.itemId, args.title, () => {
            validateMetadataForType(args.type, args.metadata);
          });
          return {
            action: "archive",
            archived: true,
            itemId: archived.id,
            title: archived.title,
          };
        }

        const existing = await requireTypedItem(args.type, {
          id: args.itemId,
          title: args.title,
          includeArchived: true,
        });

        if (args.action === "complete" && !ITEM_TYPE_MAP[args.type]?.completable) {
          throw new Error(`${args.type} items are not completable`);
        }

        const cleanedMeta = validateMetadataForType(args.type, args.metadata);
        const updateData: Prisma.ItemUncheckedUpdateInput = {};

        const rawNextTitle = args.newTitle ?? (args.itemId && args.title ? args.title : undefined);
        if (rawNextTitle !== undefined) {
          const trimmedNextTitle = rawNextTitle.trim();
          if (!trimmedNextTitle) {
            throw new Error("Title cannot be empty.");
          }
          updateData.title = trimmedNextTitle;
        }
        if (args.content !== undefined) updateData.content = args.content;
        if (args.projectId !== undefined) updateData.projectId = args.projectId;
        if (args.priority !== undefined) updateData.priority = args.priority;
        if (args.dueDate !== undefined) {
          updateData.dueDate = parseIsoDateInput(args.dueDate, "dueDate");
        }
        if (args.startDate !== undefined) {
          updateData.startDate = parseIsoDateInput(args.startDate, "startDate");
        }
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }

        const effectiveStatus = args.action === "complete" ? "done" : args.status;
        if (effectiveStatus !== undefined) {
          updateData.status = effectiveStatus;
          const nextCompletedAt = completedAtForStatus(effectiveStatus, existing);
          if (nextCompletedAt !== undefined) {
            updateData.completedAt = nextCompletedAt;
          }
        }

        if (cleanedMeta) {
          const existingMeta = parseItemMetadata(existing.metadata);
          updateData.metadata = JSON.stringify({
            ...existingMeta,
            ...cleanedMeta,
          });
        }

        const tagsUpdate = buildItemTagsReplace(
          args.tags !== undefined ? normalizeTagNames(args.tags) : undefined,
        );
        if (tagsUpdate) {
          updateData.tags = tagsUpdate;
        }

        const updated = await db.item.update({
          where: { id: existing.id },
          data: updateData,
          include: ITEM_DETAIL_INCLUDE,
        });

        return {
          action: args.action,
          item: serializeItem(updated),
        };
      },
    }),

    manageProject: tool({
      description:
        'Read full project details (`get`), create a project, or update project fields (name via `newName`, description, color, icon, domain, status, progress, startDate, targetDate). Archive a project via `update` with `status: "archived"` (no delete action).',
      inputSchema: z.object({
        action: z.enum(["get", "create", "update"]),
        projectId: z.string().min(1).optional(),
        name: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Project name (required on create; lookup key for get/update when projectId is omitted)",
          ),
        newName: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("New project name when renaming on update"),
        description: z.string().nullable().optional(),
        color: z.string().max(50).optional(),
        icon: z.string().max(50).nullable().optional(),
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        status: PROJECT_STATUS_ENUM.optional(),
        progress: z.number().int().min(0).max(100).optional(),
        startDate: z.string().nullable().optional().describe("ISO date/datetime or null to clear"),
        targetDate: z.string().nullable().optional().describe("ISO date/datetime or null to clear"),
      }),
      outputSchema: manageProjectOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageProjectOutputSchema>> => {
        const suppliedDomainId = await resolveCanonicalDomainId(args.domainKey);

        if (args.action === "get") {
          const found = await findProject({
            id: args.projectId,
            name: args.name,
            include: PROJECT_DETAIL_INCLUDE,
          });
          if (!found) {
            throw new Error("Project not found.");
          }
          return {
            action: "get",
            project: serializeProject(found),
          };
        }

        if (args.action === "create") {
          const trimmedName = args.name?.trim();
          if (!trimmedName) {
            throw new Error("Creating a project requires 'name'.");
          }
          const startDate = parseIsoDateInput(args.startDate, "startDate") ?? null;
          const targetDate = parseIsoDateInput(args.targetDate, "targetDate") ?? null;

          const data: Prisma.ProjectUncheckedCreateInput = {
            name: trimmedName,
            description: args.description ?? null,
            icon: args.icon ?? null,
            domainId: suppliedDomainId,
            startDate,
            targetDate,
            ...(args.color !== undefined ? { color: args.color } : {}),
            ...(args.status !== undefined ? { status: args.status } : {}),
            ...(args.progress !== undefined ? { progress: args.progress } : {}),
          };

          const created = await db.project.create({
            data,
            include: PROJECT_DETAIL_INCLUDE,
          });
          return {
            action: "create",
            project: serializeProject(created),
          };
        }

        const existing = await findProject({ id: args.projectId, name: args.name });
        if (!existing) {
          throw new Error("Project not found.");
        }

        const updateData: Prisma.ProjectUncheckedUpdateInput = {};
        if (args.newName !== undefined) {
          const trimmedNextName = args.newName.trim();
          if (!trimmedNextName) {
            throw new Error("Project name cannot be empty.");
          }
          updateData.name = trimmedNextName;
        }
        if (args.description !== undefined) updateData.description = args.description;
        if (args.color !== undefined) updateData.color = args.color;
        if (args.icon !== undefined) updateData.icon = args.icon;
        if (args.status !== undefined) updateData.status = args.status;
        if (args.progress !== undefined) updateData.progress = args.progress;
        if (args.startDate !== undefined) {
          updateData.startDate = parseIsoDateInput(args.startDate, "startDate");
        }
        if (args.targetDate !== undefined) {
          updateData.targetDate = parseIsoDateInput(args.targetDate, "targetDate");
        }
        if (suppliedDomainId !== null) {
          updateData.domainId = suppliedDomainId;
        }

        const updated = await db.project.update({
          where: { id: existing.id },
          data: updateData,
          include: PROJECT_DETAIL_INCLUDE,
        });
        return {
          action: "update",
          project: serializeProject(updated),
        };
      },
    }),

    recallLearning: tool({
      description:
        "Read-only. Use when the owner comes back to a topic they studied. Returns one recall `question` and up to 3 of the owner's saved notes/bookmarks on the topic. Rules: (1) ask `question` first and wait for the owner's answer before showing `notes`; (2) never schedule reviews, count items to review, or mention how long since the owner studied; (3) when the owner finishes reading or learning something, ask them for one line \"mình học được gì\" (do not summarise for them) and add it to that note or bookmark with `manageItem` `update` (`content`), keeping the existing content.",
      inputSchema: z.object({
        topic: z.string().trim().min(1).max(200),
      }),
      outputSchema: recallLearningOutputSchema,
      execute: async ({ topic }): Promise<z.infer<typeof recallLearningOutputSchema>> => {
        const items = await db.item.findMany({
          where: {
            type: { in: ["note", "bookmark"] },
            status: { not: "archived" },
            OR: buildItemTextSearchOr(topic),
          },
          orderBy: { updatedAt: "desc" },
          take: 3,
          select: { id: true, title: true, type: true, content: true },
        });
        return {
          question: RECALL_QUESTION,
          notes: items.map(({ content, ...item }) => ({
            ...item,
            takeaway: content?.trim().slice(0, RECALL_TAKEAWAY_MAX) || null,
          })),
        };
      },
    }),
  };
}
