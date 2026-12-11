import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/reset-db")({
  server: {
    handlers: {
      // POST /api/reset-db — clears all data except users (dev only)
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        if (process.env.NODE_ENV === "production") {
          return bad("Database reset is disabled in production", 403);
        }

        try {
          await db.habitLog.deleteMany();
          await db.reviewItem.deleteMany();
          await db.review.deleteMany();
          await db.link.deleteMany();
          await db.tagOnItem.deleteMany();
          await db.tag.deleteMany();
          await db.item.deleteMany();
          await db.project.deleteMany();
          await db.domain.deleteMany();
          await db.setting.deleteMany();

          return ok({ success: true, message: "All data cleared. Users preserved." });
        } catch (e) {
          return bad(`Reset failed: ${getErrorMessage(e)}`, 500);
        }
      },
    },
  },
});
