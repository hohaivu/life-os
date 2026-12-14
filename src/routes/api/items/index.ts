import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { bad, getSearchParams, ok, parseListMeta, parseMeta, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { normalizeInstallmentItemWrite } from "@/lib/services/finance-installments";
import { buildItemTagsCreate, ITEM_REST_INCLUDE } from "@/lib/services/life";
import {
  createItemSchema,
  normalizeHabitMetadataWrite,
  normalizeObligationFields,
} from "@/lib/validators";

function parseCsvFilter(value: string | null): string | { in: string[] } | undefined {
  if (!value) return undefined;
  const parts = value.split(",");
  return parts.length > 1 ? { in: parts } : value;
}

function buildItemOrderBy(
  field: string | null,
  order: Prisma.SortOrder,
): Prisma.ItemOrderByWithRelationInput {
  switch (field) {
    case "updatedAt":
      return { updatedAt: order };
    case "dueDate":
      return { dueDate: order };
    case "scheduledAt":
      return { scheduledAt: order };
    case "startDate":
      return { startDate: order };
    case "timeBlockStart":
      return { timeBlockStart: order };
    case "priority":
      return { priority: order };
    case "title":
      return { title: order };
    case "createdAt":
    default:
      return { createdAt: order };
  }
}

// GET /api/items — list with rich filtering
// POST /api/items — create
export const Route = createFileRoute("/api/items/")({
  server: {
    handlers: {
      GET: withApiAuth(async ({ request }) => {
        const sp = getSearchParams(request);
        const where: Prisma.ItemWhereInput = {};
        const andClauses: Prisma.ItemWhereInput[] = [];

        const type = parseCsvFilter(sp.get("type"));
        if (type) where.type = type;

        const status = parseCsvFilter(sp.get("status"));
        if (status) where.status = status;

        const domain = sp.get("domain");
        if (domain) where.domainId = domain;

        const project = sp.get("project");
        if (project) where.projectId = project;

        const q = sp.get("q");
        if (q) {
          andClauses.push({
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { content: { contains: q, mode: "insensitive" } },
            ],
          });
        }

        const tag = sp.get("tag");
        if (tag) where.tags = { some: { tag: { name: tag } } };

        const hasDate = sp.get("hasDate");
        if (hasDate === "true") {
          andClauses.push({
            OR: [
              { dueDate: { not: null } },
              { scheduledAt: { not: null } },
              { startDate: { not: null } },
            ],
          });
        }

        if (andClauses.length > 0) {
          where.AND = andClauses;
        }

        const order: Prisma.SortOrder = sp.get("order") === "asc" ? "asc" : "desc";
        const orderByInput = buildItemOrderBy(sp.get("orderBy"), order);
        const limit = Math.min(Math.max(Number(sp.get("limit") || 200), 1), 500);

        const items = await db.item.findMany({
          where,
          orderBy: orderByInput,
          take: limit,
          include: ITEM_REST_INCLUDE,
        });

        return ok({ items: parseListMeta(items) });
      }),
      POST: withApiAuth(async ({ request }) => {
        const parsed = await parseValidatedBody(request, createItemSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const {
          metadata: rawMetadata,
          tagNames,
          commitment,
          hardDeadline,
          promisedTo,
          ...restData
        } = parsed.data;
        const habitMeta =
          restData.type === "habit"
            ? normalizeHabitMetadataWrite(rawMetadata)
            : { ok: true as const, metadata: rawMetadata };
        if (!habitMeta.ok) return bad(habitMeta.error, 400);
        const { metadata } = habitMeta;
        const obligation = normalizeObligationFields({
          commitment,
          hardDeadline,
          promisedTo,
        });
        const data = { ...restData, ...obligation };
        const norm = normalizeInstallmentItemWrite({
          type: data.type,
          status: data.status,
          startDate: data.startDate,
          dueDate: data.dueDate,
          recurrenceRule: data.recurrenceRule,
          metadata,
        });
        if (!norm.ok) {
          return bad(norm.error, 400);
        }

        const tagsCreate = buildItemTagsCreate(tagNames);
        const createData = norm.isInstallment
          ? {
              ...data,
              status: norm.status,
              dueDate: norm.dueDate,
              recurrenceRule: norm.recurrenceRule,
              metadata: norm.metadata,
              ...(norm.status === "done" && data.completedAt === undefined
                ? { completedAt: new Date() }
                : {}),
            }
          : {
              ...data,
              ...(norm.metadata !== undefined ? { metadata: norm.metadata } : {}),
            };

        const item = await db.item.create({
          data: {
            ...createData,
            ...(tagsCreate ? { tags: tagsCreate } : {}),
          },
          include: ITEM_REST_INCLUDE,
        });

        return ok(parseMeta(item));
      }),
    },
  },
});
