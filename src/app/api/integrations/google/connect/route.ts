import { NextResponse, type NextRequest } from "next/server";
import { bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import {
  getGoogleAuthUrl,
  isGoogleCalendarConfigured,
  signOAuthState,
} from "@/lib/calendar/google-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/integrations/google/connect
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth) return bad("Unauthorized", 401);

  if (!isGoogleCalendarConfigured()) {
    return bad("Google Calendar OAuth is not configured", 400);
  }

  const state = signOAuthState(auth.userId);
  const authUrl = getGoogleAuthUrl(state);
  const isSecure =
    process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true";

  const res = NextResponse.redirect(authUrl);
  res.cookies.set("gcal-state", state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
    secure: isSecure,
  });

  return res;
}
