import { parseJsonObject } from "@/lib/api";
import { db } from "@/lib/db";
import {
  DEFAULT_NOTIFICATION_PREFS,
  resolveNotificationPrefs,
  type NotificationPrefs,
} from "@/lib/notification-policy";
import type { CurrencyCode, PreferencesDTO } from "@/types/life-os";

export interface StoredPreferences {
  aiEnabled: boolean;
  aiSmartInbox: boolean;
  aiProvider: PreferencesDTO["aiProvider"];
  aiApiKey: string;
  aiBaseUrl: string;
  aiModel: string;
  qrLoginEnabled: boolean;
  notificationsEnabled: boolean;
  notifications: NotificationPrefs;
  currency: CurrencyCode;
  timezone?: string;
  paydayDayOfMonth: number | null;
  essentialsPerDay: number;
  minimumBuffer: number;
}

export const DEFAULT_STORED_PREFERENCES: StoredPreferences = {
  aiEnabled: true,
  aiSmartInbox: true,
  aiProvider: "z-ai-sdk", // z-ai-sdk | openai-compatible | custom
  aiApiKey: "",
  aiBaseUrl: "",
  aiModel: "",
  qrLoginEnabled: true,
  notificationsEnabled: false,
  notifications: DEFAULT_NOTIFICATION_PREFS,
  currency: "VND",
  paydayDayOfMonth: null,
  essentialsPerDay: 0,
  minimumBuffer: 0,
};

/**
 * Resolve the user ID backing `prefs-<id>`. Missing IDs or `"api-token"` fall back to the
 * earliest registered user, matching single-owner token behaviour across finance and MCP.
 */
export async function resolvePrefsUserId(userId?: string): Promise<string | null> {
  if (userId && userId !== "api-token") {
    return userId;
  }
  const primaryUser = await db.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return primaryUser?.id ?? null;
}

function mergeStoredPrefs(raw: string | null | undefined): StoredPreferences {
  const saved = parseJsonObject<Partial<StoredPreferences>>(raw);
  return {
    ...DEFAULT_STORED_PREFERENCES,
    ...saved,
    notifications: resolveNotificationPrefs(saved?.notifications),
  };
}

/**
 * Load stored user preferences merged with defaults from `Setting` (`prefs-<userId>`).
 */
export async function loadStoredPrefs(userId?: string): Promise<StoredPreferences> {
  const targetUserId = await resolvePrefsUserId(userId);
  if (!targetUserId) {
    return {
      ...DEFAULT_STORED_PREFERENCES,
      notifications: resolveNotificationPrefs(null),
    };
  }

  const setting = await db.setting.findUnique({ where: { id: `prefs-${targetUserId}` } });
  return mergeStoredPrefs(setting?.value);
}

/**
 * Read, transform, and upsert `Setting` (`prefs-<userId>`) in one shared read-merge-upsert path.
 */
export async function updateStoredPrefs(
  userId: string | undefined,
  update: (current: StoredPreferences) => StoredPreferences,
): Promise<StoredPreferences> {
  const targetUserId = await resolvePrefsUserId(userId);
  const resolvedId = targetUserId ?? (userId && userId.trim() ? userId.trim() : null);
  if (!resolvedId) {
    throw new Error("No user found to update preferences.");
  }

  const prefsId = `prefs-${resolvedId}`;
  const existing = await db.setting.findUnique({ where: { id: prefsId } });
  const current = mergeStoredPrefs(existing?.value);

  const next = update(current);

  const value = JSON.stringify(next);
  await db.setting.upsert({
    where: { id: prefsId },
    update: { value },
    create: { id: prefsId, value },
  });

  return next;
}
