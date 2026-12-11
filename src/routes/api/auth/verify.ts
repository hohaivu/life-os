import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { buildSessionCookie, createSession, requireAuth, verifyTOTP } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { verify2faSchema } from "@/lib/validators";

// POST /api/auth/verify — verify TOTP code and upgrade session
export const Route = createFileRoute("/api/auth/verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowPending2FA: true });
        if (!auth) return bad("Invalid or expired session", 401);

        const parsed = await parseValidatedBody(request, verify2faSchema);
        if (!parsed.success) {
          return bad(parsed.error);
        }
        const { token } = parsed.data;

        const user = await db.user.findUnique({ where: { id: auth.userId } });
        if (!user) return bad("User not found", 401);

        if (!user.totpSecret) return bad("2FA is not set up. Please set up 2FA first.");

        const plainSecret = decryptSecret(user.totpSecret);
        const valid = verifyTOTP(token, plainSecret);
        if (!valid) return bad("Invalid verification code. Please try again.", 401);

        // Upgrade session to verified
        const newSession = createSession(user.id, user.email, true);
        const res = ok({ authenticated: true, email: user.email });
        res.headers.set("Set-Cookie", buildSessionCookie(newSession, 604800));
        return res;
      },
    },
  },
});
