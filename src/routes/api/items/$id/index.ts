import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseMeta, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { updateItemSchema } from "@/lib/validators";

// GET /api/items/[id]
// PATCH /api/items/[id]
// DELETE /api/items/[id]
export const Route = createFileRoute("/api/items/$id/")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const item = await db.item.findUnique({
          where: { id },
          include: {
            tags: { include: { tag: true } },
            domain: true,
            project: true,
            linksFrom: {
              include: {
                to: {
                  include: {
                    domain: true,
                    project: { select: { id: true, name: true, color: true } },
                  },
                },
              },
            },
            linksTo: {
              include: {
                from: {
                  include: {
                    domain: true,
                    project: { select: { id: true, name: true, color: true } },
                  },
                },
              },
            },
            habitLogs: { orderBy: { date: "desc" }, take: 60 },
          },
        });
        if (!item) return notFound();
        return ok(parseMeta(item));
      },
      PATCH: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const parsed = await parseValidatedBody(request, updateItemSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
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
                  const tag = await db.tag.upsert({
                    where: { name },
                    update: {},
                    create: { name },
                  });
                  return { itemId: id, tagId: tag.id };
                }),
              ),
            });
          }
        }

        return ok(parseMeta(item));
      },
      DELETE: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        await db.item.delete({ where: { id } }).catch(() => {});
        return ok({ deleted: true });
      },
    },
  },
});
