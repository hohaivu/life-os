import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";

// GET /api/auth/2fa-status
export const Route = createFileRoute("/api/auth/2fa-status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAuth(request);
        if (!auth) return bad("Unauthorized", 401);

        const user = await db.user.findUnique({ where: { id: auth.userId } });
        if (!user) return notFound("User not found");

        return ok({
          enabled: user.totpVerified && !!user.totpSecret,
          name: user.name,
          email: user.email,
        });
      },
    },
  },
});
