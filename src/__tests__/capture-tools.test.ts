import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { z } from "zod";

type Row = Record<string, unknown> & { id: string };

const { mockDb, store } = vi.hoisted(() => {
  const store = {
    items: [] as Row[],
    transactions: [] as Row[],
    checkIns: [] as Row[],
    habitLogs: [] as Row[],
  };
  let seq = 0;
  const create = (rows: Row[], prefix: string) =>
    vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `${prefix}-${++seq}`, ...data };
      rows.push(row);
      return row;
    });
  const mockDb = {
    domain: { findUnique: vi.fn() },
    checkIn: { create: create(store.checkIns, "ci") },
    habitLog: {
      create: create(store.habitLogs, "hl"),
      deleteMany: vi.fn(),
      findFirst: vi.fn(
        async ({ where }: { where: { itemId: string; date: { gte: Date; lt: Date } } }) =>
          store.habitLogs.find(
            (l) =>
              l.itemId === where.itemId &&
              (l.date as Date) >= where.date.gte &&
              (l.date as Date) < where.date.lt,
          ) ?? null,
      ),
    },
    item: {
      findMany: vi.fn(async () => [
        { id: "h-water", title: "Uống nước" },
        { id: "h-read", title: "Đọc sách 20 phút" },
      ]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `item-${++seq}`, ...data };
        store.items.push(row);
        return row;
      }),
    },
    financeTransaction: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `tx-${++seq}`, ...data };
        store.transactions.push(row);
        return row;
      }),
    },
    // Interactive transaction: run the callback on the mock, drop its rows when it throws.
    $transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) => {
      const rowSets = Object.values(store);
      const before = rowSets.map((rows) => rows.length);
      try {
        return await fn(mockDb);
      } catch (error) {
        rowSets.forEach((rows, i) => (rows.length = before[i]!));
        throw error;
      }
    }),
  };
  return { mockDb, store };
});

vi.mock("@/lib/db", () => ({ db: mockDb }));

import { buildCaptureTools } from "@/lib/ai/capture-tools";
import { logFrictionlessOutputSchema, triageChaosOutputSchema } from "@/lib/ai/output-schemas/core";
import { parseVietnameseAmount } from "@/lib/currency";
import { logHabitForDayKey } from "@/lib/services/life";

const tools = buildCaptureTools({ timezone: "Asia/Ho_Chi_Minh" });
type Entries = Parameters<NonNullable<typeof tools.triageChaos.execute>>[0]["entries"];

async function triage(entries: Entries): Promise<z.infer<typeof triageChaosOutputSchema>> {
  const raw = await tools.triageChaos.execute!(
    { entries },
    { toolCallId: "t", messages: [], context: {} },
  );
  return triageChaosOutputSchema.parse(raw);
}

function resetStore() {
  vi.clearAllMocks();
  for (const rows of Object.values(store)) rows.length = 0;
}

describe("triageChaos", () => {
  beforeEach(() => {
    resetStore();
    mockDb.domain.findUnique.mockImplementation(async ({ where }: { where: { key: string } }) => ({
      id: `dom-${where.key}`,
    }));
  });

  it("saves a mixed dump: a sure expense, an inbox task, an inbox idea and a journal entry", async () => {
    const out = await triage([
      { kind: "expense", text: "cf", amount: "45k" },
      { kind: "task", text: "gọi mẹ" },
      { kind: "idea", text: "ý tưởng app đọc sách", domainKey: "growth" },
      { kind: "journal", text: "hôm nay mệt" },
    ]);

    expect(out.transactions).toEqual([
      { id: expect.any(String), amount: 45_000, currency: "VND", category: "Khác" },
    ]);
    expect(store.transactions[0]).toMatchObject({
      kind: "expense",
      amount: parseVietnameseAmount("45k").amount,
      currency: "VND",
      category: "Khác",
      note: "cf",
    });
    expect(out.items.map((i) => i.kind)).toEqual(["task", "idea", "journal"]);
    expect(out.needsConfirm).toEqual([]);
    expect(out.items.length + out.transactions.length).toBe(4);

    const [task, idea, journal] = store.items;
    expect(task).toMatchObject({
      type: "task",
      status: "inbox",
      commitment: "idea",
      domainId: "dom-life",
    });
    expect(idea).toMatchObject({
      type: "idea",
      status: "inbox",
      commitment: "idea",
      domainId: "dom-growth",
    });
    expect(journal).toMatchObject({ type: "journal", status: "active", content: "hôm nay mệt" });
    expect(journal!.scheduledAt).toBeInstanceOf(Date);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    { text: "cf 45k", amount: undefined, amountText: "cf 45k" },
    { text: "cà phê", amount: "45", amountText: "45" },
  ])(
    "saves an unsure amount ($amountText) as one inbox idea in needsConfirm, never money",
    async ({ text, amount, amountText }) => {
      const out = await triage([{ kind: "expense", text, amount }]);

      expect(mockDb.financeTransaction.create).not.toHaveBeenCalled();
      expect(out.transactions).toEqual([]);
      expect(store.items).toHaveLength(1);
      expect(store.items[0]).toMatchObject({
        type: "idea",
        status: "inbox",
        commitment: "idea",
        content: `Số tiền cần xác nhận: ${amountText}`,
      });
      expect(out.needsConfirm).toEqual([
        {
          itemId: store.items[0]!.id,
          text,
          amountText,
          guess: parseVietnameseAmount(amountText).amount,
        },
      ]);
      expect(out.items).toEqual([{ id: store.items[0]!.id, kind: "idea", title: text }]);
    },
  );

  it("rolls back every row when one write fails", async () => {
    mockDb.financeTransaction.create.mockRejectedValueOnce(new Error("db down"));

    await expect(
      triage([
        { kind: "task", text: "gọi mẹ" },
        { kind: "expense", text: "cf", amount: "45k" },
      ]),
    ).rejects.toThrow("db down");
    expect(store.items).toEqual([]);
    expect(store.transactions).toEqual([]);
  });

  it.each([
    { name: "0 entries", entries: [] },
    {
      name: "31 entries",
      entries: Array.from({ length: 31 }, () => ({ kind: "task", text: "x" })),
    },
    { name: "empty text", entries: [{ kind: "task", text: "  " }] },
    { name: "text over 500 chars", entries: [{ kind: "task", text: "x".repeat(501) }] },
  ])("rejects $name", ({ entries }) => {
    const schema = tools.triageChaos.inputSchema as z.ZodType;
    expect(schema.safeParse({ entries }).success).toBe(false);
  });
});

type LogInput = Parameters<NonNullable<typeof tools.logFrictionless.execute>>[0];

async function logFrictionless(input: LogInput) {
  const raw = await tools.logFrictionless.execute!(input, {
    toolCallId: "t",
    messages: [],
    context: {},
  });
  return logFrictionlessOutputSchema.parse(raw);
}

describe("logFrictionless", () => {
  beforeEach(() => {
    resetStore();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T20:00:00.000Z")); // 03:00 on 14 Dec in ICT
    mockDb.domain.findUnique.mockResolvedValue({ id: "dom-life" });
  });

  afterEach(() => vi.useRealTimers());

  it("logs a check-in, a habit, an expense and a note in one transaction", async () => {
    const out = await logFrictionless({
      energy: 2,
      valence: 1,
      habits: [{ title: "uống nước" }],
      expenses: [{ amount: "50k", note: "ăn trưa" }],
      note: "nhớ mua quà",
    });

    expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
    expect(store.checkIns).toEqual([{ id: out.checkIn!.id, energy: 2, valence: 1 }]);
    expect(out.checkIn).toEqual({ id: expect.any(String), energy: 2, valence: 1 });
    expect(out.habits).toEqual([{ itemId: "h-water", title: "Uống nước", alreadyLogged: false }]);
    // Today is the local ICT day, not the UTC day.
    expect(store.habitLogs).toMatchObject([
      { itemId: "h-water", date: new Date("2026-12-14T00:00:00.000Z"), value: 1 },
    ]);
    expect(out.transactions).toEqual([
      { id: expect.any(String), amount: 50_000, currency: "VND", category: "Khác" },
    ]);
    expect(store.transactions[0]).toMatchObject({ kind: "expense", note: "ăn trưa" });
    expect(store.items).toEqual([
      expect.objectContaining({
        id: out.noteItemId,
        type: "note",
        status: "inbox",
        commitment: "idea",
        title: "nhớ mua quà",
        domainId: "dom-life",
      }),
    ]);
    expect(out.needsConfirm).toEqual([]);
  });

  it("logs a habit already done today once and never deletes a log", async () => {
    await logFrictionless({ habits: [{ habitId: "h-read" }] });
    const out = await logFrictionless({ habits: [{ title: "đọc sách" }] });

    expect(out.habits).toEqual([
      { itemId: "h-read", title: "Đọc sách 20 phút", alreadyLogged: true },
    ]);
    expect(store.habitLogs).toHaveLength(1);
    expect(mockDb.habitLog.deleteMany).not.toHaveBeenCalled();
  });

  it("writes nothing when a habit is unknown", async () => {
    await expect(
      logFrictionless({ energy: 2, habits: [{ title: "chạy bộ" }], note: "x" }),
    ).rejects.toThrow('No active habit matches "chạy bộ"');
    for (const rows of Object.values(store)) expect(rows).toEqual([]);
  });

  it("rolls back the check-in and habit log when a later write fails", async () => {
    mockDb.financeTransaction.create.mockRejectedValueOnce(new Error("db down"));
    await expect(
      logFrictionless({
        energy: 1,
        habits: [{ habitId: "h-water" }],
        expenses: [{ amount: "50k" }],
      }),
    ).rejects.toThrow("db down");
    for (const rows of Object.values(store)) expect(rows).toEqual([]);
  });

  it("writes one check-in for energy alone, and an unsure amount only as needsConfirm", async () => {
    const energyOnly = await logFrictionless({ energy: 3 });
    expect(store.checkIns).toHaveLength(1);
    expect(energyOnly).toMatchObject({ habits: [], transactions: [], noteItemId: null });

    const unsure = await logFrictionless({ expenses: [{ amount: "45" }] });
    expect(mockDb.financeTransaction.create).not.toHaveBeenCalled();
    expect(unsure.needsConfirm).toEqual([
      { itemId: store.items[0]!.id, text: "45", amountText: "45", guess: expect.anything() },
    ]);
  });

  it.each([
    { name: "empty input", input: {} },
    { name: "valence without energy", input: { valence: 1, note: "x" } },
    { name: "energy 4", input: { energy: 4 } },
    { name: "valence 3", input: { energy: 2, valence: 3 } },
    { name: "a habit with neither id nor title", input: { habits: [{ value: 2 }] } },
    { name: "11 habits", input: { habits: Array.from({ length: 11 }, () => ({ title: "x" })) } },
    {
      name: "11 expenses",
      input: { expenses: Array.from({ length: 11 }, () => ({ amount: "1k" })) },
    },
  ])("rejects $name", ({ input }) => {
    const schema = tools.logFrictionless.inputSchema as z.ZodType;
    expect(schema.safeParse(input).success).toBe(false);
  });
});

describe("logHabitForDayKey", () => {
  beforeEach(resetStore);

  it("logs a day once: a second call leaves one row and reports alreadyLogged", async () => {
    const first = await logHabitForDayKey({ itemId: "h-water", dateKey: "2026-12-14" });
    const second = await logHabitForDayKey({ itemId: "h-water", dateKey: "2026-12-14" });

    expect(first).toEqual({ logged: true, alreadyLogged: false });
    expect(second).toEqual({ logged: true, alreadyLogged: true });
    expect(store.habitLogs).toHaveLength(1);
  });
});
