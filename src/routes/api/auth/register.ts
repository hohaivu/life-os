import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { buildSessionCookie, createSession, hashPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { registerSchema } from "@/lib/validators";

// POST /api/auth/register
export const Route = createFileRoute("/api/auth/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const userCount = await db.user.count();
        if (userCount > 0) {
          return bad("Registration is closed", 403);
        }

        const parsed = await parseValidatedBody(request, registerSchema);
        if (!parsed.success) {
          return bad(parsed.error);
        }
        const { email, password, name } = parsed.data;

        const normalizedEmail = email.toLowerCase();
        const existing = await db.user.findUnique({ where: { email: normalizedEmail } });
        if (existing) return bad("An account with this email already exists", 409);

        const passwordHash = await hashPassword(password);
        const user = await db.user.create({
          data: {
            email: normalizedEmail,
            name: name ? name : null,
            passwordHash,
            totpVerified: false,
          },
        });

        // No 2FA required by default — fully authenticated
        const session = createSession(user.id, user.email, true);
        const res = ok({ authenticated: true, email: user.email, name: user.name });
        res.headers.set("Set-Cookie", buildSessionCookie(session, 604800));
        return res;
      },
    },
  },
});
