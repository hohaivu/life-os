import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, parseValidatedBody, parseMeta, parseListMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { quickCaptureSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/inbox")({
  server: {
    handlers: {
      // GET /api/inbox — all items in inbox status
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const items = await db.item.findMany({
          where: { status: "inbox" },
          orderBy: { createdAt: "desc" },
          include: {
            tags: { include: { tag: true } },
            domain: true,
            project: { select: { id: true, name: true, color: true } },
          },
        });
        return ok({ items: parseListMeta(items) });
      },

      // POST /api/inbox — quick capture. Minimal fields; defaults to inbox note/task.
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, quickCaptureSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const { title: rawTitle, text, type, content, domainId, projectId, metadata } = parsed.data;
        const title = (rawTitle || text || "").trim();
        const serializedMetadata =
          metadata === undefined || metadata === null
            ? undefined
            : typeof metadata === "string"
              ? metadata
              : JSON.stringify(metadata);

        const item = await db.item.create({
          data: {
            title,
            type: type || "note",
            status: "inbox",
            content: content ?? null,
            domainId: domainId ?? null,
            projectId: projectId ?? null,
            ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
          },
          include: { domain: true, project: { select: { id: true, name: true, color: true } } },
        });
        return ok(parseMeta(item));
      },
    },
  },
});
