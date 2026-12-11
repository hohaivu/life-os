import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";
import { extractSessionCookie, verifySession } from "@/lib/auth";

// GET /api/auth/session
export const Route = createFileRoute("/api/auth/session")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const token = extractSessionCookie(request);
        if (!token) return ok({ authenticated: false });

        const session = verifySession(token);
        if (!session) return ok({ authenticated: false });

        return ok({
          authenticated: session.twoFactorVerified === true,
          twoFactorVerified: session.twoFactorVerified,
          email: session.email,
          userId: session.userId,
        });
      },
    },
  },
});
