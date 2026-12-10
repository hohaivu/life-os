import { db } from "@/lib/db";
import { ok, bad, parseBody, hashPassword, createSession } from "@/lib/auth-utils";
import { buildSessionCookie } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/auth/register
export async function POST(req: NextRequest) {
  const body = await parseBody(req);
  const { email, password, name } = body;

  if (!email || !password) return bad("Email and password are required");
  if (String(password).length < 8) return bad("Password must be at least 8 characters");

  const normalizedEmail = String(email).toLowerCase();
  const existing = await db.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) return bad("An account with this email already exists", 409);

  const passwordHash = await hashPassword(String(password));
  const user = await db.user.create({
    data: {
      email: normalizedEmail,
      name: name ? String(name) : null,
      passwordHash,
      totpVerified: false,
    },
  });

  // No 2FA required by default — fully authenticated
  const session = createSession(user.id, user.email, true);
  const res = ok({ authenticated: true, email: user.email, name: user.name });
  res.headers.set("Set-Cookie", buildSessionCookie(session, 604800));
  return res;
}
