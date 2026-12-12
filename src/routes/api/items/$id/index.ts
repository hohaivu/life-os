import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseMeta, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { normalizeInstallmentItemWrite } from "@/lib/services/finance-installments";
import { buildItemTagsReplace } from "@/lib/services/life";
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

        const existing = await db.item.findUnique({
          where: { id },
          select: {
            id: true,
            type: true,
            status: true,
            startDate: true,
            dueDate: true,
            recurrenceRule: true,
            metadata: true,
          },
        });
        if (!existing) return notFound();

        const norm = normalizeInstallmentItemWrite(
          {
            type: data.type ?? existing.type,
            status: data.status,
            startDate: data.startDate,
            dueDate: data.dueDate,
            recurrenceRule: data.recurrenceRule,
            metadata,
          },
          existing,
        );
        if (!norm.ok) {
          return bad(norm.error, 400);
        }

        let serializedMetadata = norm.metadata;
        if (norm.isInstallment) {
          data.dueDate = norm.dueDate;
          data.recurrenceRule = norm.recurrenceRule;
          serializedMetadata = norm.metadata;
          if (data.status !== undefined || norm.status !== existing.status) {
            data.status = norm.status;
          }
        }

        // Handle completedAt on status change
        if (data.status === "done" && data.completedAt === undefined) {
          data.completedAt = new Date();
        }
        if (data.status && data.status !== "done" && data.completedAt === undefined) {
          data.completedAt = null;
        }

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

        const tagsUpdate = buildItemTagsReplace(tagNames);
        if (tagsUpdate) {
          await db.item.update({
            where: { id },
            data: { tags: tagsUpdate },
          });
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
