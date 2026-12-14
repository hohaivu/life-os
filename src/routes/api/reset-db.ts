import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import {
  CORE_DATA_DELETE_ORDER,
  deleteModelRows,
  EXTENDED_DATA_DELETE_ORDER,
} from "@/lib/services/backup-restore";

export const Route = createFileRoute("/api/reset-db")({
  server: {
    handlers: {
      // POST /api/reset-db — clears all user data in one FK-safe transaction (dev only)
      POST: withApiAuth(async () => {
        if (process.env.NODE_ENV === "production") {
          return bad("Database reset is disabled in production", 403);
        }

        try {
          // Keep User, ApiToken, CalendarSyncState, QrLoginToken, NotificationLog, UsageEvent (auth, connected integrations, cron idempotency log, internal metrics).
          await db.$transaction([
            ...CORE_DATA_DELETE_ORDER.map((model) => deleteModelRows(db, model)),
            ...EXTENDED_DATA_DELETE_ORDER.map((model) => deleteModelRows(db, model)),
            db.setting.deleteMany(),
          ]);

          return ok({ success: true, message: "All data cleared. Users preserved." });
        } catch (e) {
          return bad(`Reset failed: ${getErrorMessage(e)}`, 500);
        }
      }),
    },
  },
});
