import { db } from "@/lib/db";
import { ok, bad, parseBody, parseListMeta, parseMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createItemSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED_ORDER_BY = new Set([
  "createdAt",
  "updatedAt",
  "dueDate",
  "scheduledAt",
  "startDate",
  "timeBlockStart",
  "priority",
  "title",
]);

// GET /api/items — list with rich filtering
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const sp = req.nextUrl.searchParams;
  const where: any = {};
  const andClauses: any[] = [];

  const type = sp.get("type");
  if (type) where.type = type.split(",").length > 1 ? { in: type.split(",") } : type;

  const status = sp.get("status");
  if (status) where.status = status.split(",").length > 1 ? { in: status.split(",") } : status;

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

  const requestedOrderBy = sp.get("orderBy") || "createdAt";
  const orderBy = ALLOWED_ORDER_BY.has(requestedOrderBy) ? requestedOrderBy : "createdAt";
  const order = sp.get("order") === "asc" ? "asc" : "desc";
  const limit = Math.min(Math.max(Number(sp.get("limit") || 200), 1), 500);

  const items = await db.item.findMany({
    where,
    orderBy: { [orderBy]: order },
    take: limit,
    include: {
      tags: { include: { tag: true } },
      domain: true,
      project: { select: { id: true, name: true, color: true } },
    },
  });

  return ok({ items: parseListMeta(items as any[]) });
}

// POST /api/items — create
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
  const parsed = createItemSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid item payload", 400);
  }

  const { metadata, tagNames, ...data } = parsed.data;
  const serializedMetadata =
    metadata === undefined
      ? undefined
      : metadata === null
        ? null
        : typeof metadata === "string"
          ? metadata
          : JSON.stringify(metadata);

  const item = await db.item.create({
    data: {
      ...data,
      ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
      ...(tagNames?.length
        ? {
            tags: {
              create: await Promise.all(
                tagNames.map(async (name) => ({
                  tag: { connectOrCreate: { where: { name }, create: { name } } },
                })),
              ),
            },
          }
        : {}),
    },
    include: {
      tags: { include: { tag: true } },
      domain: true,
      project: { select: { id: true, name: true, color: true } },
    },
  });

  return ok(parseMeta(item as any));
}
