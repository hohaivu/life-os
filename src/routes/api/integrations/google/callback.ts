import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { bad, getCookie, getSearchParams, redirect, serializeCookie } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import {
  createGoogleOAuthClient,
  isGoogleCalendarConfigured,
  verifyOAuthState,
} from "@/lib/calendar/google-sync";

function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

export const Route = createFileRoute("/api/integrations/google/callback")({
  server: {
    handlers: {
      // GET /api/integrations/google/callback
      GET: async ({ request }) => {
        const auth = await requireAuth(request);
        if (!auth) return bad("Unauthorized", 401);

        if (!isGoogleCalendarConfigured()) {
          return bad("Google Calendar OAuth is not configured", 400);
        }

        const sp = getSearchParams(request);
        const oauthError = sp.get("error");
        if (oauthError) {
          return bad(`Google OAuth error: ${oauthError}`, 400);
        }

        const code = sp.get("code");
        const state = sp.get("state");
        const cookieState = getCookie(request, "gcal-state");

        if (!code || !state || !cookieState || !timingSafeEqualStrings(state, cookieState)) {
          return bad("Invalid OAuth state", 400);
        }

        const verified = verifyOAuthState(state);
        if (!verified || verified.userId !== auth.userId) {
          return bad("OAuth state verification failed", 400);
        }

        const oauth2 = createGoogleOAuthClient();
        const { tokens } = await oauth2.getToken(code);

        if (!tokens.access_token) {
          return bad("Google OAuth did not return an access token", 400);
        }

        const existing = await db.calendarSyncState.findUnique({
          where: { userId: auth.userId },
          select: { refreshTokenEnc: true },
        });

        const accessTokenEnc = encryptSecret(tokens.access_token);
        const refreshTokenEnc = tokens.refresh_token
          ? encryptSecret(tokens.refresh_token)
          : existing?.refreshTokenEnc || "";

        if (!refreshTokenEnc) {
          return bad("Google OAuth did not return a refresh token", 400);
        }

        const tokenExpiry =
          typeof tokens.expiry_date === "number" ? new Date(tokens.expiry_date) : null;

        await db.calendarSyncState.upsert({
          where: { userId: auth.userId },
          update: {
            calendarId: "primary",
            accessTokenEnc,
            refreshTokenEnc,
            tokenExpiry,
            enabled: true,
          },
          create: {
            userId: auth.userId,
            calendarId: "primary",
            accessTokenEnc,
            refreshTokenEnc,
            tokenExpiry,
            enabled: true,
          },
        });

        const baseUrl = process.env.APP_BASE_URL?.trim() || request.url;
        const redirectTarget = new URL("/app?view=settings&google=connected", baseUrl);
        const clearCookie = serializeCookie("gcal-state", "", {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 0,
        });

        return redirect(redirectTarget, 307, { "Set-Cookie": clearCookie });
      },
    },
  },
});
