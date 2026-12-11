import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { buildSessionCookie, createSession, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { loginSchema } from "@/lib/validators";

// POST /api/auth/login
export const Route = createFileRoute("/api/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = await parseValidatedBody(request, loginSchema);
        if (!parsed.success) {
          return bad(parsed.error);
        }
        const { email, password } = parsed.data;

        const user = await db.user.findUnique({ where: { email: email.toLowerCase() } });
        if (!user) return bad("Invalid email or password", 401);

        const valid = await verifyPassword(password, user.passwordHash);
        if (!valid) return bad("Invalid email or password", 401);

        // If user has 2FA enabled AND verified, require verification
        if (user.totpVerified && user.totpSecret) {
          const session = createSession(user.id, user.email, false);
          const res = ok({ requiresVerification: true, email: user.email });
          res.headers.set("Set-Cookie", buildSessionCookie(session, 600));
          return res;
        }

        // No 2FA — fully authenticated directly
        const session = createSession(user.id, user.email, true);
        const res = ok({ authenticated: true, email: user.email, name: user.name });
        res.headers.set("Set-Cookie", buildSessionCookie(session, 604800));
        return res;
      },
    },
  },
});
