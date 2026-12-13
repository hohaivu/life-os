import { createFileRoute } from "@tanstack/react-router";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { ok, bad, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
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
    timezone: getEffectiveTimezone(prefs.timezone),
    hasApiKey: !!aiApiKey,
  };
}

export const Route = createFileRoute("/api/preferences")({
  server: {
    handlers: {
      // GET /api/preferences
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const prefs = await loadStoredPrefs(auth.userId);
        return ok(serializePreferences(prefs));
      },

      // PATCH /api/preferences
      PATCH: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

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
          if (incomingKey !== undefined) {
            if (incomingKey === "") {
              // Preserve existing saved API key when empty string is sent
              next.aiApiKey = current.aiApiKey;
            } else {
              next.aiApiKey = encryptSecret(incomingKey);
            }
          }
          return next;
        });

        return ok(serializePreferences(merged));
      },
    },
  },
});
