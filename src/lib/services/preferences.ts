import { isAiProvider } from "@/lib/ai/models";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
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
  /** Unset when never chosen or retired (legacy built-in SDK); provider resolution then infers from env. */
  aiProvider?: PreferencesDTO["aiProvider"];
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
async function resolvePrefsUserId(userId?: string): Promise<string | null> {
  if (userId && userId !== "api-token") {
    return userId;
  }
  const primaryUser = await db.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return primaryUser?.id ?? null;
}

export function mergeStoredPrefs(raw: string | null | undefined): StoredPreferences {
  const saved = parseJsonObject<Partial<StoredPreferences>>(raw);
  return {
    ...DEFAULT_STORED_PREFERENCES,
    ...saved,
    // Retired (legacy built-in SDK) and unknown providers read as unset.
    aiProvider: isAiProvider(saved?.aiProvider) ? saved.aiProvider : undefined,
    notifications: resolveNotificationPrefs(saved?.notifications),
  };
}

export function getPrefsCurrency(prefs: Pick<StoredPreferences, "currency"> | null): string {
  return typeof prefs?.currency === "string" && prefs.currency ? prefs.currency : "VND";
}

export function getPrefsTimezone(prefs: Pick<StoredPreferences, "timezone"> | null): string {
  return getEffectiveTimezone(typeof prefs?.timezone === "string" ? prefs.timezone : undefined);
}

/**
 * Load stored user preferences merged with defaults from `Setting` (`prefs-<userId>`).
 */
export async function loadStoredPrefs(userId?: string): Promise<StoredPreferences> {
  const targetUserId = await resolvePrefsUserId(userId);
  if (!targetUserId) {
    return mergeStoredPrefs(null);
  }

  const setting = await db.setting.findUnique({ where: { id: `prefs-${targetUserId}` } });
  return mergeStoredPrefs(setting?.value);
}

export async function resolveUserTimezone(userId?: string): Promise<string> {
  return getPrefsTimezone(await loadStoredPrefs(userId));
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
