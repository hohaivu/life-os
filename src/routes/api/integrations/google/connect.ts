import { createFileRoute } from "@tanstack/react-router";
import { bad, redirect, serializeCookie } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import {
  getGoogleAuthUrl,
  isGoogleCalendarConfigured,
  signOAuthState,
} from "@/lib/calendar/google-sync";

export const Route = createFileRoute("/api/integrations/google/connect")({
  server: {
    handlers: {
      // GET /api/integrations/google/connect
      GET: async ({ request }) => {
        const auth = await requireAuth(request);
        if (!auth) return bad("Unauthorized", 401);

        if (!isGoogleCalendarConfigured()) {
          return bad("Google Calendar OAuth is not configured", 400);
        }

        const state = signOAuthState(auth.userId);
        const authUrl = getGoogleAuthUrl(state);
        const isSecure =
          process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true";

        const cookie = serializeCookie("gcal-state", state, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 600,
          secure: isSecure,
        });

        return redirect(authUrl, 307, { "Set-Cookie": cookie });
      },
    },
  },
});
