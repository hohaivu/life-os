import { createFileRoute } from "@tanstack/react-router";
import { bad, getSearchParams, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createLinkSchema } from "@/lib/validators";

// GET /api/items/[id]/links — return related items (both directions)
// POST /api/items/[id]/links — create a link from this item to another
// DELETE /api/items/[id]/links — remove a link
export const Route = createFileRoute("/api/items/$id/links")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const [linksFrom, linksTo] = await Promise.all([
          db.link.findMany({
            where: { fromId: id },
            include: {
              to: {
                include: {
                  domain: true,
                  project: { select: { id: true, name: true, color: true } },
                },
              },
            },
          }),
          db.link.findMany({
            where: { toId: id },
            include: {
              from: {
                include: {
                  domain: true,
                  project: { select: { id: true, name: true, color: true } },
                },
              },
            },
          }),
        ]);
        return ok({
          outgoing: linksFrom.map((l) => ({ ...l, to: l.to })),
          incoming: linksTo.map((l) => ({ ...l, from: l.from })),
        });
      },
      POST: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const parsed = await parseValidatedBody(request, createLinkSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }
        const linkType = parsed.data.type || "related";
        const link = await db.link.upsert({
          where: { fromId_toId_type: { fromId: id, toId: parsed.data.toId, type: linkType } },
          update: { note: parsed.data.note },
          create: { fromId: id, toId: parsed.data.toId, type: linkType, note: parsed.data.note },
        });
        return ok(link);
      },
      DELETE: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const sp = getSearchParams(request);
        const toId = sp.get("toId");
        const type = sp.get("type") || "related";
        if (!toId) return bad("toId is required");
        await db.link.deleteMany({ where: { fromId: id, toId, type } }).catch(() => {});
        return ok({ deleted: true });
      },
    },
  },
});
