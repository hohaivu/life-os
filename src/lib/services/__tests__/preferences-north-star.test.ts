import { describe, expect, it, vi } from "vite-plus/test";
import { updatePreferencesSchema } from "@/lib/validators";

vi.mock("@/lib/db", () => {
  const settings = new Map<string, string>();
  return {
    db: {
      user: { findFirst: async () => ({ id: "u1" }) },
      setting: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          settings.has(where.id) ? { value: settings.get(where.id) } : null,
        upsert: async ({ where, update }: { where: { id: string }; update: { value: string } }) => {
          settings.set(where.id, update.value);
        },
      },
    },
  };
});

const { loadStoredPrefs, mergeStoredPrefs, updateStoredPrefs } =
  await import("@/lib/services/preferences");

describe("northStar preference", () => {
  it("validator trims, accepts 500 characters and rejects 501", () => {
    expect(updatePreferencesSchema.parse({ northStar: "  Be kind  " }).northStar).toBe("Be kind");
    expect(updatePreferencesSchema.safeParse({ northStar: "a".repeat(500) }).success).toBe(true);
    expect(updatePreferencesSchema.safeParse({ northStar: "a".repeat(501) }).success).toBe(false);
  });

  it("defaults to an empty string for stored prefs saved before northStar existed", () => {
    expect(mergeStoredPrefs(JSON.stringify({ currency: "USD" })).northStar).toBe("");
  });

  it("round-trips northStar without changing other preferences", async () => {
    await updateStoredPrefs("u1", (current) => ({ ...current, currency: "USD" }));
    const { northStar } = updatePreferencesSchema.parse({ northStar: " Family first " });
    await updateStoredPrefs("u1", (current) => ({ ...current, northStar: northStar ?? "" }));
    const prefs = await loadStoredPrefs("u1");
    expect(prefs.northStar).toBe("Family first");
    expect(prefs.currency).toBe("USD");
  });
});
