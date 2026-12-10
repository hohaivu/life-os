import { db } from "@/lib/db";
import { ok, bad, parseBody, verifyTOTP, createSession } from "@/lib/auth-utils";
import { buildSessionCookie, requireAuth } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/auth/verify — verify TOTP code and upgrade session
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowPending2FA: true });
  if (!auth) return bad("Invalid or expired session", 401);

  const body = await parseBody(req);
  const { token } = body;
  if (!token) return bad("Verification code is required");

  const user = await db.user.findUnique({ where: { id: auth.userId } });
  if (!user) return bad("User not found", 401);

  if (!user.totpSecret) return bad("2FA is not set up. Please set up 2FA first.");

  const plainSecret = decryptSecret(user.totpSecret);
  const valid = verifyTOTP(String(token), plainSecret);
  if (!valid) return bad("Invalid verification code. Please try again.", 401);

  // Upgrade session to verified
  const newSession = createSession(user.id, user.email, true);
  const res = ok({ authenticated: true, email: user.email });
  res.headers.set("Set-Cookie", buildSessionCookie(newSession, 604800));
  return res;
}
