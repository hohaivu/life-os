import { describe, expect, it } from "vite-plus/test";
import {
  COMMITMENT_VALUES,
  createItemSchema,
  updateItemSchema,
  quickCaptureSchema,
  isCommitmentState,
  isCommittedState,
  normalizeObligationFields,
  hasRealObligation,
  createProjectSchema,
  updateProjectSchema,
  updateReviewSchema,
  updatePreferencesSchema,
  updateFinanceAccountSchema,
} from "@/lib/validators";
import { buildHabitMetadata } from "@/lib/services/life";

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
      paydayDayOfMonth: 25,
      essentialsPerDay: 100_000,
      minimumBuffer: 2_000_000,
      role: "superuser",
    });
    expect(prefs.currency).toBe("VND");
    expect(prefs.paydayDayOfMonth).toBe(25);
    expect(prefs.essentialsPerDay).toBe(100_000);
    expect(prefs.minimumBuffer).toBe(2_000_000);
    expect((prefs as Record<string, unknown>).role).toBeUndefined();
    expect(updatePreferencesSchema.safeParse({ paydayDayOfMonth: 0 }).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ paydayDayOfMonth: 32 }).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ essentialsPerDay: -1 }).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ minimumBuffer: -1 }).success).toBe(false);

    // Partial account update must require at least one field and must not inject default balance/currency
    expect(updateFinanceAccountSchema.safeParse({}).success).toBe(false);
    const renameOnly = updateFinanceAccountSchema.parse({ name: "VCB Main" });
    expect(renameOnly).toEqual({ name: "VCB Main" });
    expect("balance" in renameOnly).toBe(false);
    expect("currency" in renameOnly).toBe(false);
  });

  it("createItemSchema and updateItemSchema preserve subscription and installment metadata while stripping unknown keys", () => {
    const installmentParsed = createItemSchema.parse({
      type: "finance",
      title: "MacBook Pro",
      status: "active",
      startDate: "2026-12-12T12:00:00.000Z",
      dueDate: "2026-12-12T12:00:00.000Z",
      metadata: {
        kind: "installment",
        total: 12_000_000,
        months: 12,
        amount: 1_000_000,
        paidCount: 0,
        provider: "FE Credit",
        currency: "VND",
        evilMetaKey: "drop",
      },
    });
    expect(installmentParsed.metadata).toEqual({
      kind: "installment",
      total: 12_000_000,
      months: 12,
      amount: 1_000_000,
      paidCount: 0,
      provider: "FE Credit",
      currency: "VND",
    });

    const subParsed = createItemSchema.parse({
      type: "finance",
      title: "Netflix",
      metadata: {
        kind: "subscription",
        amount: 260_000,
        currency: "VND",
        recurring: "monthly",
        category: "Giải trí",
      },
    });
    expect(subParsed.metadata).toEqual({
      kind: "subscription",
      amount: 260_000,
      currency: "VND",
      recurring: "monthly",
      category: "Giải trí",
    });

    const updated = updateItemSchema.parse({
      status: "done",
      dueDate: null,
      metadata: {
        kind: "installment",
        total: 12_000_000,
        months: 12,
        amount: 1_000_000,
        paidCount: 12,
        provider: null,
        currency: "VND",
      },
    });
    expect(updated.status).toBe("done");
    expect(updated.dueDate).toBeNull();
    expect(updated.metadata).toEqual({
      kind: "installment",
      total: 12_000_000,
      months: 12,
      amount: 1_000_000,
      paidCount: 12,
      provider: null,
      currency: "VND",
    });
  });

  it("validates commitment states, hardDeadline, promisedTo, and quickCaptureSchema", () => {
    for (const commitment of COMMITMENT_VALUES) {
      expect(isCommitmentState(commitment)).toBe(true);
      const parsed = createItemSchema.parse({
        type: "task",
        title: `Task ${commitment}`,
        commitment,
        hardDeadline: true,
        promisedTo: "  Minh  ",
      });
      expect(parsed.commitment).toBe(commitment);
      expect(parsed.hardDeadline).toBe(true);
      expect(parsed.promisedTo).toBe("Minh");
      expect(quickCaptureSchema.parse({ title: "Quick", commitment }).commitment).toBe(commitment);
    }
    expect(isCommitmentState("maybe")).toBe(false);
    expect(isCommittedState("commit")).toBe(true);
    expect(isCommittedState("scheduled")).toBe(true);
    expect(isCommittedState("idea")).toBe(false);
    expect(isCommittedState("want")).toBe(false);

    expect(
      createItemSchema.safeParse({ type: "task", title: "Bad", commitment: "maybe" }).success,
    ).toBe(false);
    expect(quickCaptureSchema.safeParse({ title: "Bad", commitment: "maybe" }).success).toBe(false);
    expect(
      createItemSchema.safeParse({
        type: "task",
        title: "Too long promise",
        promisedTo: "a".repeat(121),
      }).success,
    ).toBe(false);
    expect(updateItemSchema.parse({ promisedTo: null, hardDeadline: false })).toEqual({
      promisedTo: null,
      hardDeadline: false,
    });
  });

  it("normalizes obligations away for idea/want and preserves them on commit/scheduled", () => {
    expect(
      normalizeObligationFields({
        commitment: "idea",
        hardDeadline: true,
        promisedTo: "Minh",
      }),
    ).toEqual({
      commitment: "idea",
      hardDeadline: false,
      promisedTo: null,
    });

    expect(
      normalizeObligationFields({
        commitment: "want",
        hardDeadline: true,
        promisedTo: "Lan",
      }),
    ).toEqual({
      commitment: "want",
      hardDeadline: false,
      promisedTo: null,
    });

    expect(
      normalizeObligationFields({
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "  Lan  ",
      }),
    ).toEqual({
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    expect(
      normalizeObligationFields({
        commitment: "scheduled",
        promisedTo: "   ",
      }),
    ).toEqual({
      commitment: "scheduled",
      promisedTo: null,
    });

    // Partial updates against existing items
    expect(normalizeObligationFields({}, { commitment: "commit" })).toEqual({});

    expect(normalizeObligationFields({ commitment: "want" }, { commitment: "commit" })).toEqual({
      commitment: "want",
      hardDeadline: false,
      promisedTo: null,
    });

    expect(
      normalizeObligationFields({ hardDeadline: true, promisedTo: "Minh" }, { commitment: "idea" }),
    ).toEqual({
      hardDeadline: false,
      promisedTo: null,
    });

    expect(
      normalizeObligationFields(
        { commitment: "commit", hardDeadline: true, promisedTo: "Lan" },
        { commitment: "idea" },
      ),
    ).toEqual({
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    expect(hasRealObligation({ hardDeadline: false, promisedTo: null })).toBe(false);
    expect(hasRealObligation({ hardDeadline: false, promisedTo: "   " })).toBe(false);
    expect(hasRealObligation({ hardDeadline: true, promisedTo: null })).toBe(true);
    expect(hasRealObligation({ hardDeadline: false, promisedTo: "Minh" })).toBe(true);
  });

  it("promotes idea to commit on active activation unless commitment is explicit", () => {
    expect(normalizeObligationFields({ status: "active" }, { commitment: "idea" })).toEqual({
      commitment: "commit",
    });

    expect(
      normalizeObligationFields(
        { status: "active", hardDeadline: true, promisedTo: "  Lan  " },
        { commitment: "idea" },
      ),
    ).toEqual({
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    expect(
      normalizeObligationFields(
        { status: "active", commitment: "idea", hardDeadline: true, promisedTo: "Minh" },
        { commitment: "idea" },
      ),
    ).toEqual({
      commitment: "idea",
      hardDeadline: false,
      promisedTo: null,
    });

    expect(
      normalizeObligationFields({ status: "active", commitment: "want" }, { commitment: "idea" }),
    ).toEqual({
      commitment: "want",
      hardDeadline: false,
      promisedTo: null,
    });

    expect(normalizeObligationFields({ status: "active" }, { commitment: "want" })).toEqual({
      hardDeadline: false,
      promisedTo: null,
    });

    expect(normalizeObligationFields({ status: "active" }, { commitment: "scheduled" })).toEqual(
      {},
    );

    expect(normalizeObligationFields({ status: "archived" }, { commitment: "idea" })).toEqual({
      hardDeadline: false,
      promisedTo: null,
    });
  });

  it("habit minLabel is trimmed, capped at 120 chars, and cleared by an empty string", () => {
    const habit = (minLabel: string) =>
      createItemSchema.safeParse({ type: "habit", title: "Read", metadata: { minLabel } });
    const ok = habit("  1 page  ");
    expect(ok.success && ok.data.metadata).toMatchObject({ minLabel: "1 page" });
    expect(habit("x".repeat(120)).success).toBe(true);
    expect(habit("x".repeat(121)).success).toBe(false);

    const existing = { cadence: "daily", target: 1, minLabel: "1 page" };
    expect(buildHabitMetadata({ existing, minLabel: "" })).toEqual({ cadence: "daily", target: 1 });
    expect(buildHabitMetadata({ existing, unit: "pages" })).toMatchObject({ minLabel: "1 page" });
  });
});
