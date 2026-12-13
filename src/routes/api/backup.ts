import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { backupPayloadSchema } from "@/lib/backup-schema";
import {
  BackupRestoreConflictError,
  restoreBackupInTransaction,
} from "@/lib/services/backup-restore";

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
            await restoreBackupInTransaction(tx, body);
          });

          return ok({ success: true, message: "Backup restored successfully" });
        } catch (e) {
          if (e instanceof BackupRestoreConflictError) {
            return bad(e.message, 409);
          }
          return bad(`Restore failed: ${getErrorMessage(e)}`, 500);
        }
      },
    },
  },
});
