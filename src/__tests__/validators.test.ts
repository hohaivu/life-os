import { describe, expect, it } from "vite-plus/test";
import {
  createItemSchema,
  updateItemSchema,
  createProjectSchema,
  updateProjectSchema,
  updateReviewSchema,
  updatePreferencesSchema,
} from "@/lib/validators";

describe("Zod allowlist validators", () => {
  it("createItemSchema accepts valid payloads with time-blocking fields and strips unknown mass-assignment fields", () => {
    const input = {
      type: "task",
      title: "Deep work block",
      status: "active",
      priority: 3,
      energy: 2,
      durationMinutes: 60,
      timeBlockStart: "2026-12-12T09:00:00.000Z",
      timeBlockEnd: "2026-12-12T10:00:00.000Z",
      recurrenceRule: "weekly",
      tagNames: ["focus", "work"],
      metadata: { estimate: "1h" },
      // Mass-assignment / internal fields that MUST be stripped:
      id: "injected-id",
      createdAt: "2020-01-01T00:00:00.000Z",
      externalEventId: "gcal-hijack",
      isAdmin: true,
    };

    const parsed = createItemSchema.parse(input);
    expect(parsed.title).toBe("Deep work block");
    expect(parsed.durationMinutes).toBe(60);
    expect(parsed.energy).toBe(2);
    expect(parsed.timeBlockStart).toBeInstanceOf(Date);
    expect(parsed.timeBlockEnd).toBeInstanceOf(Date);
    expect(parsed.recurrenceRule).toBe("weekly");
    expect((parsed as Record<string, unknown>).id).toBeUndefined();
    expect((parsed as Record<string, unknown>).createdAt).toBeUndefined();
    expect((parsed as Record<string, unknown>).externalEventId).toBeUndefined();
    expect((parsed as Record<string, unknown>).isAdmin).toBeUndefined();
  });

  it("updateItemSchema accepts partial updates including null dates and strips unknown fields", () => {
    const parsed = updateItemSchema.parse({
      status: "done",
      dueDate: null,
      durationMinutes: 45,
      energy: 3,
      externalEtag: "evil-etag",
    });

    expect(parsed.status).toBe("done");
    expect(parsed.dueDate).toBeNull();
    expect(parsed.durationMinutes).toBe(45);
    expect(parsed.energy).toBe(3);
    expect((parsed as Record<string, unknown>).externalEtag).toBeUndefined();
  });

  it("rejects invalid item types or out-of-range durationMinutes", () => {
    expect(createItemSchema.safeParse({ type: "not-a-type", title: "Bad" }).success).toBe(false);
    expect(createItemSchema.safeParse({ type: "task", title: "   " }).success).toBe(false);
    expect(updateItemSchema.safeParse({ durationMinutes: 9999 }).success).toBe(false);
  });

  it("createProjectSchema and updateProjectSchema strip unknown fields", () => {
    const created = createProjectSchema.parse({
      name: "Q1 Launch",
      progress: 25,
      targetDate: "2027-03-01T00:00:00.000Z",
      id: "hacked",
    });
    expect(created.name).toBe("Q1 Launch");
    expect(created.targetDate).toBeInstanceOf(Date);
    expect((created as Record<string, unknown>).id).toBeUndefined();

    const updated = updateProjectSchema.parse({
      status: "completed",
      progress: 100,
      unknownProp: "drop-me",
    });
    expect(updated.status).toBe("completed");
    expect((updated as Record<string, unknown>).unknownProp).toBeUndefined();
  });

  it("updateReviewSchema and updatePreferencesSchema validate allowlists and strip unknown keys", () => {
    const review = updateReviewSchema.parse({
      wins: "Shipped auth",
      mood: 4,
      energy: 3,
      priorities: ["Test", "Deploy"],
      hackedField: 123,
    });
    expect(review.wins).toBe("Shipped auth");
    expect((review as Record<string, unknown>).hackedField).toBeUndefined();

    const prefs = updatePreferencesSchema.parse({
      aiEnabled: true,
      aiProvider: "openai-compatible",
      currency: "VND",
      role: "superuser",
    });
    expect(prefs.currency).toBe("VND");
    expect((prefs as Record<string, unknown>).role).toBeUndefined();
  });
});
