import { createFileRoute } from "@tanstack/react-router";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";
import { ok, bad, parseJsonObject, parseValidatedBody } from "@/lib/api";
import { requireAuth, type AuthContext } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { updatePreferencesSchema } from "@/lib/validators";

const DEFAULT_PREFS = {
  aiEnabled: true,
  aiSmartInbox: true,
  aiProvider: "z-ai-sdk", // z-ai-sdk | openai-compatible | custom
  aiApiKey: "",
  aiBaseUrl: "",
  aiModel: "",
  qrLoginEnabled: true,
  notificationsEnabled: false,
  currency: "VND",
};

type StoredPrefs = typeof DEFAULT_PREFS & { timezone?: string };

async function resolvePrefsId(auth: AuthContext): Promise<string> {
  if (auth.via === "session") {
    return `prefs-${auth.userId}`;
  }
  const primaryUser = await db.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return `prefs-${primaryUser?.id ?? auth.userId}`;
}

export const Route = createFileRoute("/api/preferences")({
  server: {
    handlers: {
      // GET /api/preferences
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const prefsId = await resolvePrefsId(auth);
        const setting = await db.setting.findUnique({ where: { id: prefsId } });
        const saved = parseJsonObject<Partial<StoredPrefs>>(setting?.value);
        const prefs: StoredPrefs = saved ? { ...DEFAULT_PREFS, ...saved } : DEFAULT_PREFS;

        const { aiApiKey, ...safePrefs } = prefs;
        return ok({
          ...safePrefs,
          timezone: getEffectiveTimezone(prefs.timezone),
          hasApiKey: !!aiApiKey,
        });
      },

      // PATCH /api/preferences
      PATCH: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, updatePreferencesSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const prefsId = await resolvePrefsId(auth);
        const existing = await db.setting.findUnique({ where: { id: prefsId } });
        const savedExisting = parseJsonObject<Partial<StoredPrefs>>(existing?.value);
        const current: StoredPrefs = savedExisting
          ? { ...DEFAULT_PREFS, ...savedExisting }
          : { ...DEFAULT_PREFS };

        const { aiApiKey: incomingKey, ...restData } = parsed.data;
        const merged = { ...current, ...restData };

        if (incomingKey !== undefined) {
          if (incomingKey === "") {
            // Preserve existing saved API key when empty string is sent
            merged.aiApiKey = current.aiApiKey;
          } else {
            merged.aiApiKey = encryptSecret(incomingKey);
          }
        }

        await db.setting.upsert({
          where: { id: prefsId },
          update: { value: JSON.stringify(merged) },
          create: { id: prefsId, value: JSON.stringify(merged) },
        });

        const { aiApiKey, ...safePrefs } = merged;
        return ok({
          ...safePrefs,
          timezone: getEffectiveTimezone(merged.timezone),
          hasApiKey: !!aiApiKey,
        });
      },
    },
  },
});
