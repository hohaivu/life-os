import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { fake } = vi.hoisted(() => ({ fake: { current: null as unknown } }));

vi.mock("@/lib/db", () => ({
  db: {
    get userMemory() {
      return (fake.current as ReturnType<typeof createUserMemoryFake>).userMemory;
    },
  },
}));

import {
  DEFAULT_ADDRESS_FORM,
  getAddressForm,
  isMemoryInUse,
  listPromptMemories,
  loadPromptAddressForm,
  observeMemory,
  updateMemoryByOwner,
} from "@/lib/services/user-memory";
import { buildManagerTools } from "@/lib/ai/tools";
import { createUserMemoryFake } from "./helpers/user-memory-fake-db";
import type { z } from "zod";

const DAY = 86_400_000;
const T0 = new Date("2026-12-13T00:00:00.000Z");

let store: ReturnType<typeof createUserMemoryFake>;

beforeEach(() => {
  store = createUserMemoryFake();
  fake.current = store;
});

describe("isMemoryInUse", () => {
  it.each([
    ["explicit, 1 observation", { source: "explicit", evidenceCount: 1, expiresAt: null }, true],
    ["inferred, 2 observations", { source: "inferred", evidenceCount: 2, expiresAt: null }, false],
    ["inferred, 3 observations", { source: "inferred", evidenceCount: 3, expiresAt: null }, true],
    [
      "slip_event, 5 observations, expired",
      { source: "slip_event", evidenceCount: 5, expiresAt: T0 },
      false,
    ],
    [
      "explicit but expired",
      { source: "explicit", evidenceCount: 1, expiresAt: new Date(T0.getTime() - 1) },
      false,
    ],
  ])("%s → %s", (_label, m, expected) => {
    expect(isMemoryInUse(m, T0)).toBe(expected);
  });
});

describe("observeMemory", () => {
  it("n observations of a fresh key give one row with evidenceCount n and the last lastObservedAt", async () => {
    for (let i = 0; i < 4; i++) {
      await observeMemory(
        { key: " slip:too_big ", category: "slip_pattern", value: "Big", source: "slip_event" },
        new Date(T0.getTime() + i * DAY),
      );
    }
    expect(store.rows).toHaveLength(1);
    const last = new Date(T0.getTime() + 3 * DAY);
    expect(store.rows[0]).toMatchObject({
      key: "slip:too_big",
      evidenceCount: 4,
      lastObservedAt: last,
      expiresAt: new Date(last.getTime() + 90 * DAY),
    });
  });

  it("creates explicit rows without expiry", async () => {
    const row = await observeMemory(
      { key: "k", category: "c", value: "v", source: "explicit" },
      T0,
    );
    expect(row).toMatchObject({ evidenceCount: 1, source: "explicit", expiresAt: null });
  });

  it("never changes an explicit row from inferred or slip_event observations", async () => {
    await observeMemory({ key: "k", category: "pref", value: "orig", source: "explicit" }, T0);
    for (const source of ["inferred", "slip_event"] as const) {
      await observeMemory({ key: "k", category: "other", value: "new", source }, T0);
    }
    expect(store.rows[0]).toMatchObject({
      category: "pref",
      value: "orig",
      source: "explicit",
      expiresAt: null,
      evidenceCount: 3,
    });
  });

  it("an explicit observation upgrades an inferred row and clears expiry", async () => {
    await observeMemory({ key: "k", category: "c", value: "a", source: "inferred" }, T0);
    await observeMemory({ key: "k", category: "c", value: "b", source: "explicit" }, T0);
    expect(store.rows[0]).toMatchObject({ value: "b", source: "explicit", expiresAt: null });
  });
});

describe("observeMemory under overlapping writes", () => {
  it("two overlapping first saves of one key give one row with evidenceCount 2", async () => {
    const input = { key: "address_form", category: "preference", value: "tớ – cậu" } as const;
    await Promise.all([
      observeMemory({ ...input, source: "explicit" }, T0),
      observeMemory({ ...input, source: "explicit" }, T0),
    ]);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]?.evidenceCount).toBe(2);
  });

  it("an owner confirmation that lands before an inferred write is kept", async () => {
    const row = await observeMemory(
      { key: "k", category: "c", value: "inferred", source: "inferred" },
      T0,
    );
    const updateMany = store.userMemory.updateMany.getMockImplementation()!;
    store.userMemory.updateMany.mockImplementationOnce(async (args) => {
      await updateMemoryByOwner(row.id, { value: "owner" }, T0);
      return updateMany(args);
    });

    await observeMemory({ key: "k", category: "c", value: "late", source: "inferred" }, T0);
    expect(store.rows[0]).toMatchObject({ value: "owner", source: "explicit", evidenceCount: 2 });
  });
});

describe("loadPromptAddressForm", () => {
  it("uses the saved address form even when 25 newer memories fill the prompt list", async () => {
    const now = new Date();
    await observeMemory(
      { key: "address_form", category: "preference", value: "tớ – cậu", source: "explicit" },
      now,
    );
    for (let i = 0; i < 25; i++) {
      await observeMemory({ key: `e${i}`, category: "c", value: "v", source: "explicit" }, now);
    }
    expect((await listPromptMemories(now)).map((m) => m.key)).not.toContain("address_form");
    expect(await loadPromptAddressForm(now)).toBe("tớ – cậu");
  });

  it("falls back to the default for a not-in-use address form", async () => {
    await observeMemory(
      { key: "address_form", category: "preference", value: "em – anh", source: "inferred" },
      T0,
    );
    expect(await loadPromptAddressForm(T0)).toBe(DEFAULT_ADDRESS_FORM);
  });
});

describe("listPromptMemories", () => {
  it("returns only in-use rows, newest first, at most 25", async () => {
    const now = new Date();
    for (let i = 0; i < 30; i++) {
      await observeMemory({ key: `e${i}`, category: "c", value: "v", source: "explicit" }, now);
    }
    await observeMemory({ key: "weak", category: "c", value: "v", source: "inferred" }, now);

    const list = await listPromptMemories(now);
    expect(list).toHaveLength(25);
    expect(list.map((m) => m.key)).not.toContain("weak");
    expect(list[0]?.key).toBe("e29");
  });
});

describe("getAddressForm", () => {
  it("falls back to the default and uses a stored address_form row", () => {
    expect(getAddressForm([])).toBe(DEFAULT_ADDRESS_FORM);
    expect(getAddressForm([{ key: "address_form", value: "tớ – cậu" }])).toBe("tớ – cậu");
  });
});

describe("saveUserMemory tool", () => {
  it("without source saves an explicit row that the next prompt uses", async () => {
    const tools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    const result = await tools.saveUserMemory.execute!(
      { category: "preference", key: "coffee", value: "black" },
      { toolCallId: "t1", messages: [], context: {} },
    );
    expect(result).toMatchObject({ saved: true, source: "explicit", evidenceCount: 1 });
    expect((await listPromptMemories()).map((m) => m.key)).toEqual(["coffee"]);
  });

  it("keeps the pre-trim validation contract for calls without source", async () => {
    const tools = buildManagerTools({
      source: "web",
      createdProposals: [],
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    const schema = tools.saveUserMemory.inputSchema as z.ZodType;
    // Spaces-only value passed the base tool's min(1) and was trimmed on write.
    expect(schema.safeParse({ category: "c", key: "k", value: "   " }).success).toBe(true);
    // Surrounding spaces count against the max, as in the base tool.
    expect(
      schema.safeParse({ category: "c", key: ` ${"k".repeat(120)}`, value: "v" }).success,
    ).toBe(false);
    expect(schema.safeParse({ category: "c", key: "k".repeat(120), value: "v" }).success).toBe(
      true,
    );
  });
});
