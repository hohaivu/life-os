import { db } from "@/lib/db";
import { ok, bad, notFound, parseBody, parseMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { updateItemSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/items/[id]
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const item = await db.item.findUnique({
    where: { id },
    include: {
      tags: { include: { tag: true } },
      domain: true,
      project: true,
      linksFrom: { include: { to: { include: { domain: true, project: { select: { id: true, name: true, color: true } } } } } },
      linksTo: { include: { from: { include: { domain: true, project: { select: { id: true, name: true, color: true } } } } } },
      habitLogs: { orderBy: { date: "desc" }, take: 60 },
    },
  });
  if (!item) return notFound();
  return ok(parseMeta(item as any));
}

// PATCH /api/items/[id]
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const body = await parseBody(req);
  const parsed = updateItemSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid item update payload", 400);
  }

  const { metadata, tagNames, ...data } = parsed.data;

  // Handle completedAt on status change
  if (data.status === "done" && data.completedAt === undefined) {
    data.completedAt = new Date();
  }
  if (data.status && data.status !== "done" && data.completedAt === undefined) {
    data.completedAt = null;
  }

  const serializedMetadata =
    metadata === undefined
      ? undefined
      : metadata === null
        ? null
        : typeof metadata === "string"
          ? metadata
          : JSON.stringify(metadata);

  const item = await db.item.update({
    where: { id },
    data: {
      ...data,
      ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
    },
    include: {
      tags: { include: { tag: true } },
      domain: true,
      project: { select: { id: true, name: true, color: true } },
    },
  });

  // Tag sync
  if (tagNames !== undefined) {
    await db.tagOnItem.deleteMany({ where: { itemId: id } });
    if (tagNames.length) {
      await db.tagOnItem.createMany({
        data: await Promise.all(
          tagNames.map(async (name) => {
            const tag = await db.tag.upsert({ where: { name }, update: {}, create: { name } });
            return { itemId: id, tagId: tag.id };
          }),
        ),
      });
    }
  }

  return ok(parseMeta(item as any));
}

// DELETE /api/items/[id]
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  await db.item.delete({ where: { id } }).catch(() => {});
  return ok({ deleted: true });
}
