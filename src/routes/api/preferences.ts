import { createFileRoute } from "@tanstack/react-router";
import { DEFAULT_AI_PROVIDER } from "@/lib/ai/models";
import { inferEnvProvider } from "@/lib/ai/provider";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { ok, bad, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { encryptSecret } from "@/lib/crypto";
import { resolveNotificationPrefs } from "@/lib/notification-policy";
import {
  loadStoredPrefs,
  updateStoredPrefs,
  type StoredPreferences,
} from "@/lib/services/preferences";
import { updatePreferencesSchema } from "@/lib/validators";

function serializePreferences(prefs: StoredPreferences) {
  const { aiApiKey, ...safePrefs } = prefs;
  return {
    ...safePrefs,
    // Show the provider the resolver will use, so a saved key goes to the provider on screen.
    aiProvider: prefs.aiProvider ?? inferEnvProvider() ?? DEFAULT_AI_PROVIDER,
    timezone: getEffectiveTimezone(prefs.timezone),
    hasApiKey: !!aiApiKey,
  };
}

export const Route = createFileRoute("/api/preferences")({
  server: {
    handlers: {
      // GET /api/preferences
      GET: withApiAuth(async ({ auth }) => {
        const prefs = await loadStoredPrefs(auth.userId);
        return ok(serializePreferences(prefs));
      }),

      // PATCH /api/preferences
      PATCH: withApiAuth(async ({ request, auth }) => {
        const parsed = await parseValidatedBody(request, updatePreferencesSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const {
          aiApiKey: incomingKey,
          notifications: incomingNotifications,
          ...restData
        } = parsed.data;
        const merged = await updateStoredPrefs(auth.userId, (current) => {
          const next: StoredPreferences = {
            ...current,
            ...restData,
            notifications: incomingNotifications
              ? resolveNotificationPrefs({ ...current.notifications, ...incomingNotifications })
              : current.notifications,
          };
          // Preserve existing saved API key when empty string is sent
          if (incomingKey) {
            next.aiApiKey = encryptSecret(incomingKey);
          }
          return next;
        });

        return ok(serializePreferences(merged));
      }),
    },
  },
});
