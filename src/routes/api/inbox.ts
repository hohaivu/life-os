import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, parseValidatedBody, parseMeta, parseListMeta } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { normalizeInstallmentItemWrite } from "@/lib/services/finance-installments";
import { ITEM_REST_DOMAIN_PROJECT_INCLUDE, ITEM_REST_INCLUDE } from "@/lib/services/life";
import { normalizeObligationFields, quickCaptureSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/inbox")({
  server: {
    handlers: {
      // GET /api/inbox — all items in inbox status
      GET: withApiAuth(async () => {
        const items = await db.item.findMany({
          where: { status: "inbox" },
          orderBy: { createdAt: "desc" },
          include: ITEM_REST_INCLUDE,
        });
        return ok({ items: parseListMeta(items) });
      }),

      // POST /api/inbox — quick capture. Minimal fields; defaults to inbox note/task.
      POST: withApiAuth(async ({ request }) => {
        const parsed = await parseValidatedBody(request, quickCaptureSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const {
          title: rawTitle,
          text,
          type,
          commitment: rawCommitment,
          content,
          domainId,
          projectId,
          metadata,
        } = parsed.data;
        const title = (rawTitle || text || "").trim();
        const itemType = type || "note";
        const obligation = normalizeObligationFields({
          commitment: rawCommitment ?? "idea",
        });
        const norm = normalizeInstallmentItemWrite({
          type: itemType,
          status: "inbox",
          metadata,
        });
        if (!norm.ok) {
          return bad(norm.error, 400);
        }

        const item = await db.item.create({
          data: {
            title,
            type: itemType,
            status: norm.isInstallment ? norm.status : "inbox",
            ...obligation,
            content: content ?? null,
            domainId: domainId ?? null,
            projectId: projectId ?? null,
            ...(norm.isInstallment
              ? {
                  dueDate: norm.dueDate,
                  recurrenceRule: norm.recurrenceRule,
                  metadata: norm.metadata,
                }
              : norm.metadata !== undefined
                ? { metadata: norm.metadata }
                : {}),
          },
          include: ITEM_REST_DOMAIN_PROJECT_INCLUDE,
        });
        return ok(parseMeta(item));
      }),
    },
  },
});
