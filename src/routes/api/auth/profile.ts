import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { updateProfileSchema } from "@/lib/validators";

// PATCH /api/auth/profile
export const Route = createFileRoute("/api/auth/profile")({
  server: {
    handlers: {
      PATCH: async ({ request }) => {
        const auth = await requireAuth(request);
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, updateProfileSchema);
        if (!parsed.success) {
          return bad(parsed.error);
        }
        const { name } = parsed.data;

        await db.user.update({
          where: { id: auth.userId },
          data: { name: name ? name : null },
        });

        return ok({ success: true });
      },
    },
  },
});
