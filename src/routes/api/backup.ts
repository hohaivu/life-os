import { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { backupPayloadSchema, type BackupJsonValue } from "@/lib/backup-schema";

function toNullableJsonInput(
  value: BackupJsonValue | null | undefined,
): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as Prisma.InputJsonValue;
}

function toRequiredJsonInput(
  value: BackupJsonValue,
): Prisma.JsonNullValueInput | Prisma.InputJsonValue {
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
}

export const Route = createFileRoute("/api/backup")({
  server: {
    handlers: {
      // GET /api/backup — full database export as JSON (v2)
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const [
          domains,
          projects,
          items,
          links,
          tags,
          tagOnItems,
          reviews,
          reviewItems,
          habitLogs,
          reminders,
          financeAccounts,
          financeBudgets,
          financeTransactions,
          userMemories,
          pendingActions,
          agentMessages,
        ] = await Promise.all([
          db.domain.findMany(),
          db.project.findMany(),
          db.item.findMany(),
          db.link.findMany(),
          db.tag.findMany(),
          db.tagOnItem.findMany(),
          db.review.findMany(),
          db.reviewItem.findMany(),
          db.habitLog.findMany(),
          db.reminder.findMany(),
          db.financeAccount.findMany(),
          db.financeBudget.findMany(),
          db.financeTransaction.findMany(),
          db.userMemory.findMany(),
          db.pendingAction.findMany(),
          db.agentMessage.findMany(),
        ]);

        return ok({
          version: 2,
          exportedAt: new Date().toISOString(),
          domains,
          projects,
          items,
          links,
          tags,
          tagOnItems,
          habitLogs,
          reviews,
          reviewItems,
          reminders,
          financeAccounts,
          financeBudgets,
          financeTransactions,
          userMemories,
          pendingActions,
          agentMessages,
        });
      },

      // POST /api/backup — restore from JSON backup inside an atomic transaction
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, backupPayloadSchema);
        if (!parsed.success) return bad("Invalid backup file");
        const body = parsed.data;

        try {
          await db.$transaction(async (tx) => {
            // Conditionally replace new sections only when present in the backup (v1 files stay safe)
            if (body.financeTransactions !== undefined) await tx.financeTransaction.deleteMany();
            if (body.financeAccounts !== undefined) await tx.financeAccount.deleteMany();
            if (body.financeBudgets !== undefined) await tx.financeBudget.deleteMany();
            if (body.userMemories !== undefined) await tx.userMemory.deleteMany();
            if (body.pendingActions !== undefined) await tx.pendingAction.deleteMany();
            if (body.agentMessages !== undefined) await tx.agentMessage.deleteMany();

            // Clear existing core tables (Reminder, TagOnItem, ReviewItem also cascade from Item/Tag/Review)
            await tx.habitLog.deleteMany();
            await tx.reviewItem.deleteMany();
            await tx.review.deleteMany();
            await tx.link.deleteMany();
            await tx.tagOnItem.deleteMany();
            await tx.tag.deleteMany();
            await tx.item.deleteMany();
            await tx.project.deleteMany();
            await tx.domain.deleteMany();

            // Recreate parents before children
            if (body.domains?.length) {
              await tx.domain.createMany({ data: body.domains });
            }
            if (body.tags?.length) {
              await tx.tag.createMany({ data: body.tags });
            }
            if (body.projects?.length) {
              await tx.project.createMany({ data: body.projects });
            }
            if (body.items?.length) {
              await tx.item.createMany({ data: body.items });
            }
            if (body.links?.length) {
              await tx.link.createMany({ data: body.links });
            }
            if (body.reviews?.length) {
              await tx.review.createMany({ data: body.reviews });
            }
            if (body.habitLogs?.length) {
              await tx.habitLog.createMany({ data: body.habitLogs });
            }
            if (body.reminders?.length) {
              await tx.reminder.createMany({ data: body.reminders });
            }
            if (body.tagOnItems?.length) {
              await tx.tagOnItem.createMany({ data: body.tagOnItems });
            }
            if (body.reviewItems?.length) {
              await tx.reviewItem.createMany({ data: body.reviewItems });
            }
            if (body.financeAccounts?.length) {
              await tx.financeAccount.createMany({ data: body.financeAccounts });
            }
            if (body.financeTransactions?.length) {
              await tx.financeTransaction.createMany({ data: body.financeTransactions });
            }
            if (body.financeBudgets?.length) {
              await tx.financeBudget.createMany({ data: body.financeBudgets });
            }
            if (body.userMemories?.length) {
              await tx.userMemory.createMany({ data: body.userMemories });
            }
            if (body.pendingActions?.length) {
              await tx.pendingAction.createMany({
                data: body.pendingActions.map((action) => ({
                  ...action,
                  channelRef: toNullableJsonInput(action.channelRef),
                  payload: toRequiredJsonInput(action.payload),
                })),
              });
            }
            if (body.agentMessages?.length) {
              await tx.agentMessage.createMany({
                data: body.agentMessages.map((message) => ({
                  ...message,
                  toolCalls: toNullableJsonInput(message.toolCalls),
                })),
              });
            }
          });

          return ok({ success: true, message: "Backup restored successfully" });
        } catch (e) {
          return bad(`Restore failed: ${getErrorMessage(e)}`, 500);
        }
      },
    },
  },
});
