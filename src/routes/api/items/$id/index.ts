import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseItemMetadata, parseMeta, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isInstallmentMeta } from "@/lib/finance-commitments";
import { FinanceServiceError } from "@/lib/services/finance";
import { normalizeInstallmentItemWrite } from "@/lib/services/finance-installments";
import { buildItemTagsReplace } from "@/lib/services/life";
import { normalizeObligationFields, updateItemSchema } from "@/lib/validators";

const ITEM_PATCH_INCLUDE = {
  tags: { include: { tag: true } },
  domain: true,
  project: { select: { id: true, name: true, color: true } },
} as const;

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

        const { metadata, tagNames, commitment, hardDeadline, promisedTo, ...restData } =
          parsed.data;
        const tagsUpdate = buildItemTagsReplace(tagNames);
        const hasInstallmentRelevantField =
          metadata !== undefined ||
          restData.type !== undefined ||
          restData.status !== undefined ||
          restData.startDate !== undefined ||
          restData.dueDate !== undefined ||
          restData.recurrenceRule !== undefined;

        if (!hasInstallmentRelevantField) {
          const exists = await db.item.findUnique({
            where: { id },
            select: {
              id: true,
              commitment: true,
              hardDeadline: true,
              promisedTo: true,
            },
          });
          if (!exists) return notFound();

          const obligation = normalizeObligationFields(
            { commitment, hardDeadline, promisedTo },
            exists,
          );
          const item = await db.item.update({
            where: { id },
            data: { ...restData, ...obligation },
            include: ITEM_PATCH_INCLUDE,
          });
          if (tagsUpdate) {
            await db.item.update({
              where: { id },
              data: { tags: tagsUpdate },
            });
          }
          return ok(parseMeta(item));
        }

        try {
          const item = await db.$transaction(async (tx) => {
            const existing = await tx.item.findUnique({
              where: { id },
              select: {
                id: true,
                type: true,
                status: true,
                commitment: true,
                hardDeadline: true,
                promisedTo: true,
                startDate: true,
                dueDate: true,
                recurrenceRule: true,
                metadata: true,
              },
            });
            if (!existing) {
              throw new FinanceServiceError("Not found", 404);
            }

            const obligation = normalizeObligationFields(
              { commitment, hardDeadline, promisedTo },
              existing,
            );
            const normalizedData = { ...restData, ...obligation };

            const existingIsInstallment =
              existing.type === "finance" &&
              isInstallmentMeta(parseItemMetadata(existing.metadata));
            const altersInstallmentState =
              metadata !== undefined ||
              normalizedData.startDate !== undefined ||
              normalizedData.dueDate !== undefined ||
              normalizedData.status !== undefined ||
              (normalizedData.type !== undefined && normalizedData.type !== existing.type);

            let updatedItem;
            if (existingIsInstallment && !altersInstallmentState) {
              if (
                typeof normalizedData.recurrenceRule === "string" &&
                normalizedData.recurrenceRule.trim().length > 0
              ) {
                throw new FinanceServiceError(
                  "Installment items cannot have a recurrenceRule.",
                  400,
                );
              }
              updatedItem = await tx.item.update({
                where: { id },
                data: normalizedData,
                include: ITEM_PATCH_INCLUDE,
              });
            } else {
              const norm = normalizeInstallmentItemWrite(
                {
                  type: normalizedData.type ?? existing.type,
                  status: normalizedData.status,
                  startDate: normalizedData.startDate,
                  dueDate: normalizedData.dueDate,
                  recurrenceRule: normalizedData.recurrenceRule,
                  metadata,
                },
                existing,
              );
              if (!norm.ok) {
                throw new FinanceServiceError(norm.error, 400);
              }

              const updateData = { ...normalizedData };
              let serializedMetadata = norm.metadata;
              if (norm.isInstallment) {
                updateData.dueDate = norm.dueDate;
                updateData.recurrenceRule = norm.recurrenceRule;
                serializedMetadata = norm.metadata;
                if (updateData.status !== undefined || norm.status !== existing.status) {
                  updateData.status = norm.status;
                }
              }

              // Handle completedAt on status change
              if (updateData.status === "done" && updateData.completedAt === undefined) {
                updateData.completedAt = new Date();
              }
              if (
                updateData.status &&
                updateData.status !== "done" &&
                updateData.completedAt === undefined
              ) {
                updateData.completedAt = null;
              }

              const finalWriteData = {
                ...updateData,
                ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
              };

              if (existingIsInstallment || norm.isInstallment) {
                const updated = await tx.item.updateMany({
                  where: {
                    id,
                    type: existing.type,
                    status: existing.status,
                    metadata: existing.metadata,
                    startDate: existing.startDate,
                    dueDate: existing.dueDate,
                    recurrenceRule: existing.recurrenceRule,
                  },
                  data: finalWriteData,
                });
                if (updated.count !== 1) {
                  throw new FinanceServiceError(
                    "Installment state changed; please refresh and retry.",
                    409,
                  );
                }
                const refreshed = await tx.item.findUnique({
                  where: { id },
                  include: ITEM_PATCH_INCLUDE,
                });
                if (!refreshed) {
                  throw new FinanceServiceError("Not found", 404);
                }
                updatedItem = refreshed;
              } else {
                updatedItem = await tx.item.update({
                  where: { id },
                  data: finalWriteData,
                  include: ITEM_PATCH_INCLUDE,
                });
              }
            }

            if (tagsUpdate) {
              await tx.item.update({
                where: { id },
                data: { tags: tagsUpdate },
              });
            }

            return updatedItem;
          });

          return ok(parseMeta(item));
        } catch (err) {
          if (err instanceof FinanceServiceError) {
            return err.status === 404 ? notFound(err.message) : bad(err.message, err.status);
          }
          throw err;
        }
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
