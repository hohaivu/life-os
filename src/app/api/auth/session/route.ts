import { ok, verifySession } from "@/lib/auth-utils";
import { extractSessionCookie } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/auth/session
export async function GET(req: NextRequest) {
  const token = extractSessionCookie(req);
  if (!token) return ok({ authenticated: false });

  const session = verifySession(token);
  if (!session) return ok({ authenticated: false });

  return ok({
    authenticated: session.twoFactorVerified === true,
    twoFactorVerified: session.twoFactorVerified,
    email: session.email,
    userId: session.userId,
  });
}
