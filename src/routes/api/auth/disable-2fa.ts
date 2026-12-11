import { createFileRoute } from "@tanstack/react-router";
import { bad, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";

// POST /api/auth/disable-2fa
export const Route = createFileRoute("/api/auth/disable-2fa")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await requireAuth(request);
        if (!auth) return bad("Unauthorized", 401);

        await db.user.update({
          where: { id: auth.userId },
          data: { totpSecret: null, totpVerified: false },
        });

        return ok({ success: true, message: "2FA disabled" });
      },
    },
  },
});
