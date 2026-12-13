import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, store } = await vi.hoisted(async () =>
  (await import("./helpers/clean-slate-store")).createCleanSlateStore(),
);

vi.mock("@/lib/db", () => ({ db: mockDb }));

import { buildFocusTools } from "@/lib/ai/focus-tools";
import { declareBacklogBankruptcyOutputSchema } from "@/lib/ai/output-schemas/core";
import { DAY_MS, HOUR_MS, makeAction, makeTask, NOW, TIMEZONE } from "./helpers/clean-slate-store";

type BankruptcyArgs = { action: "preview" | "apply" | "undo"; idleDays?: number };

// Parsing with the outputSchema also checks every result against it.
async function run(args: BankruptcyArgs) {
  const execute = buildFocusTools({ timezone: TIMEZONE }).declareBacklogBankruptcy.execute!;
  const raw = await execute(args, { toolCallId: "t", messages: [], context: {} });
  return declareBacklogBankruptcyOutputSchema.parse(raw);
}

describe("declareBacklogBankruptcy", () => {
  const pastDue = new Date("2026-12-01T00:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    store.items = [
      makeTask({
        id: "idle-10",
        updatedAt: new Date(NOW.getTime() - 10 * DAY_MS),
        dueDate: pastDue,
      }),
      makeTask({ id: "recent-past", dueDate: pastDue }),
      makeTask({
        id: "promised",
        promisedTo: "Minh",
        updatedAt: new Date(NOW.getTime() - 40 * DAY_MS),
        dueDate: pastDue,
      }),
    ];
    store.actions = [
      makeAction({ id: "stale", createdAt: new Date(NOW.getTime() - 60 * HOUR_MS) }),
    ];
    store.settings.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("preview writes nothing and uses idleDays", async () => {
    const preview = await run({ action: "preview", idleDays: 7 });

    expect(preview).toMatchObject({ action: "preview", idleDays: 7 });
    if (preview.action !== "preview") throw new Error("expected preview");
    expect(preview.snooze.map((t) => t.id)).toEqual(["idle-10"]);
    expect(preview.clearDate.map((t) => t.id)).toEqual(["recent-past"]);
    expect(preview.keep.map((t) => t.id)).toEqual(["promised"]);
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.pendingAction.updateMany).not.toHaveBeenCalled();
    expect(mockDb.setting.upsert).not.toHaveBeenCalled();
  });

  it("apply then undo restores status and dueDate; a second undo is a no-op", async () => {
    const applied = await run({ action: "apply", idleDays: 7 });
    expect(applied).toEqual({
      action: "apply",
      idleDays: 7,
      applied: true,
      snoozedCount: 1,
      clearedDateCount: 1,
      expiredActionsCount: 1,
    });
    const byId = (id: string) => store.items.find((i) => i.id === id)!;
    expect(byId("idle-10").status).toBe("snoozed");
    expect(byId("recent-past").dueDate).toBeNull();
    expect(byId("promised")).toMatchObject({ status: "active", dueDate: pastDue });

    expect(await run({ action: "undo" })).toEqual({
      action: "undo",
      undone: true,
      restoredItems: 2,
      restoredActions: 1,
    });
    expect(byId("idle-10")).toMatchObject({ status: "active", dueDate: pastDue });
    expect(byId("recent-past").dueDate).toEqual(pastDue);
    expect(store.actions[0].status).toBe("pending");

    vi.clearAllMocks();
    expect(await run({ action: "undo" })).toMatchObject({ undone: false });
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.pendingAction.updateMany).not.toHaveBeenCalled();
  });

  it("apply with the default 14 days clears the date of a 10-day idle task instead of snoozing it", async () => {
    await run({ action: "apply" });

    const idle = store.items.find((i) => i.id === "idle-10")!;
    expect(idle).toMatchObject({ status: "active", dueDate: null });
  });
});
