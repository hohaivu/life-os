import type { Prisma } from "@prisma/client";
import { tool } from "ai";
import { z } from "zod";
import { ITEM_TYPE_MAP } from "@/lib/constants";
import { db } from "@/lib/db";
import { parseItemMetadata } from "@/lib/services/finance";
import {
  completedAtForStatus,
  findTypedItem,
  parseIsoDateInput,
  resolveCanonicalDomainId,
  toIsoOrNull,
} from "@/lib/services/life";
import type { ItemMetadata } from "@/types/life-os";
import { archiveTypedItem, CANONICAL_DOMAIN_ENUM, DOMAIN_PROJECT_INCLUDE } from "./life-tools";

const MANAGED_ITEM_TYPES = ["goal", "milestone", "note", "idea", "bookmark"] as const;
type ManagedItemType = (typeof MANAGED_ITEM_TYPES)[number];

const MANAGED_ITEM_TYPE_ENUM = z.enum(MANAGED_ITEM_TYPES);
const ITEM_STATUS_ENUM = z.enum(["inbox", "active", "done", "snoozed", "archived"]);
const BOOKMARK_MEDIUM_ENUM = z.enum(["book", "article", "course", "movie", "video", "podcast"]);
const BOOKMARK_STATUS_ENUM = z.enum(["queued", "reading", "finished"]);

const ITEM_DETAIL_INCLUDE = {
  ...DOMAIN_PROJECT_INCLUDE,
  tags: {
    include: {
      tag: { select: { name: true } },
    },
  },
} as const;

const ALLOWED_METADATA_KEYS: Record<ManagedItemType, ReadonlySet<string>> = {
  goal: new Set(["measure"]),
  milestone: new Set(),
  note: new Set(),
  idea: new Set(),
  bookmark: new Set(["author", "url", "medium", "status", "rating", "currentPage", "totalPages"]),
};

const ITEM_METADATA_INPUT_SCHEMA = z
  .object({
    measure: z.string().optional().describe("Goal measure/target description (goal only)"),
    author: z.string().optional().describe("Author or creator (bookmark only)"),
    url: z.string().optional().describe("Resource URL (bookmark only)"),
    medium: BOOKMARK_MEDIUM_ENUM.optional().describe("Bookmark medium (bookmark only)"),
    status: BOOKMARK_STATUS_ENUM.optional().describe("Bookmark reading status (bookmark only)"),
    rating: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Bookmark rating 0-5 (bookmark only)"),
    currentPage: z.number().int().min(0).optional().describe("Current page >= 0 (bookmark only)"),
    totalPages: z.number().int().min(0).optional().describe("Total pages >= 0 (bookmark only)"),
  })
  .optional();

function normalizeTagNames(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const normalized = raw.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function buildNestedTagCreates(names: string[]) {
  return names.map((name) => ({
    tag: { connectOrCreate: { where: { name }, create: { name } } },
  }));
}

function validateMetadataForType(
  type: ManagedItemType,
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  const allowed = ALLOWED_METADATA_KEYS[type];
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue;
    if (!allowed.has(key)) {
      throw new Error(`metadata.${key} is not valid for ${type}`);
    }
    cleaned[key] = value;
  }
  return cleaned;
}

interface SerializableItem {
  id: string;
  type: string;
  title: string;
  status: string;
  content?: string | null;
  priority?: number;
  dueDate?: Date | string | null;
  startDate?: Date | string | null;
  completedAt?: Date | string | null;
  metadata?: string | ItemMetadata | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  domain?: { key: string; name?: string | null } | null;
  project?: { id: string; name: string } | null;
  tags?: Array<{ tag: { name: string } }>;
}

function serializeItem(item: SerializableItem) {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    status: item.status,
    domain: item.domain?.key ?? null,
    project: item.project ? { id: item.project.id, name: item.project.name } : null,
    content: item.content ?? null,
    priority: item.priority ?? 0,
    dueDate: toIsoOrNull(item.dueDate),
    startDate: toIsoOrNull(item.startDate),
    completedAt: toIsoOrNull(item.completedAt),
    tags: (item.tags ?? []).map((entry) => entry.tag.name),
    metadata: parseItemMetadata(item.metadata),
    createdAt: toIsoOrNull(item.createdAt),
    updatedAt: toIsoOrNull(item.updatedAt),
  };
}

/**
 * Build AI/MCP item management tools (goals, milestones, notes, ideas, bookmarks).
 */
export function buildItemTools(_opts: { timezone: string }) {
  return {
    manageItem: tool({
      description:
        "Read full details (`get`), create, update, complete (`milestone` only), or archive (soft-delete, reversible via `update` with status `active`) items of type `goal`, `milestone`, `note`, `idea`, or `bookmark`, including content, dates, tags, and type-specific metadata.",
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
      execute: async (args) => {
        if (args.action === "get") {
          const found = await findTypedItem(args.type, {
            id: args.itemId,
            title: args.title,
            includeArchived: true,
          });
          if (!found) {
            throw new Error(`${args.type} item not found.`);
          }
          const loaded = await db.item.findUnique({
            where: { id: found.id },
            include: ITEM_DETAIL_INCLUDE,
          });
          if (!loaded) {
            throw new Error(`${args.type} item not found.`);
          }
          return {
            action: "get",
            item: serializeItem(loaded),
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
          const domainId = await resolveCanonicalDomainId(args.domainKey);
          const status = args.status ?? "active";
          const tagNames = args.tags ? normalizeTagNames(args.tags) : [];
          const serializedMetadata =
            cleanedMeta && Object.keys(cleanedMeta).length > 0
              ? JSON.stringify(cleanedMeta)
              : undefined;

          const created = await db.item.create({
            data: {
              type: args.type,
              title: trimmedTitle,
              content: args.content ?? null,
              domainId,
              projectId: args.projectId ?? null,
              status,
              priority: args.priority ?? 1,
              dueDate,
              startDate,
              completedAt: status === "done" ? new Date() : null,
              ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
              ...(tagNames.length > 0 ? { tags: { create: buildNestedTagCreates(tagNames) } } : {}),
            },
            include: ITEM_DETAIL_INCLUDE,
          });

          return {
            action: "create",
            item: serializeItem(created),
          };
        }

        if (args.action === "archive") {
          const archived = await archiveTypedItem(args.type, args.itemId, args.title);
          return {
            action: "archive",
            archived: true,
            itemId: archived.id,
            title: archived.title,
          };
        }

        if (args.action === "complete" && !ITEM_TYPE_MAP[args.type]?.completable) {
          throw new Error(`${args.type} items are not completable`);
        }

        const existing = await findTypedItem(args.type, {
          id: args.itemId,
          title: args.title,
          includeArchived: true,
        });
        if (!existing) {
          throw new Error(`${args.type} item not found.`);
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
        if (args.domainKey !== undefined) {
          updateData.domainId = await resolveCanonicalDomainId(args.domainKey);
        }

        const effectiveStatus = args.action === "complete" ? "done" : args.status;
        if (effectiveStatus !== undefined) {
          updateData.status = effectiveStatus;
          const nextCompletedAt = completedAtForStatus(effectiveStatus, existing);
          if (nextCompletedAt !== undefined) {
            updateData.completedAt = nextCompletedAt;
          }
        }

        if (cleanedMeta && Object.keys(cleanedMeta).length > 0) {
          const existingMeta = parseItemMetadata(existing.metadata);
          updateData.metadata = JSON.stringify({
            ...existingMeta,
            ...cleanedMeta,
          });
        }

        if (args.tags !== undefined) {
          const tagNames = normalizeTagNames(args.tags);
          updateData.tags =
            tagNames.length > 0
              ? { deleteMany: {}, create: buildNestedTagCreates(tagNames) }
              : { deleteMany: {} };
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
  };
}
