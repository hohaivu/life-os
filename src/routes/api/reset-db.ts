import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/reset-db")({
  server: {
    handlers: {
      // POST /api/reset-db — clears all user data in one FK-safe transaction (dev only)
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        if (process.env.NODE_ENV === "production") {
          return bad("Database reset is disabled in production", 403);
        }

        try {
          // Keep User, ApiToken, CalendarSyncState, QrLoginToken, NotificationLog (auth, connected integrations, cron idempotency log).
          await db.$transaction([
            db.habitLog.deleteMany(),
            db.reminder.deleteMany(),
            db.reviewItem.deleteMany(),
            db.review.deleteMany(),
            db.link.deleteMany(),
            db.tagOnItem.deleteMany(),
            db.tag.deleteMany(),
            db.item.deleteMany(),
            db.project.deleteMany(),
            db.domain.deleteMany(),
            db.financeTransaction.deleteMany(),
            db.financeAccount.deleteMany(),
            db.financeBudget.deleteMany(),
            db.userMemory.deleteMany(),
            db.pendingAction.deleteMany(),
            db.agentMessage.deleteMany(),
            db.setting.deleteMany(),
          ]);

          return ok({ success: true, message: "All data cleared. Users preserved." });
        } catch (e) {
          return bad(`Reset failed: ${getErrorMessage(e)}`, 500);
        }
      },
    },
  },
});
