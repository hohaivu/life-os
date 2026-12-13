import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { z } from "zod";

type Row = Record<string, unknown> & { id: string };

const { mockDb, store } = vi.hoisted(() => {
  const store = { items: [] as Row[], transactions: [] as Row[] };
  let seq = 0;
  const mockDb = {
    domain: { findUnique: vi.fn() },
    item: {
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
      const before = { items: store.items.length, transactions: store.transactions.length };
      try {
        return await fn(mockDb);
      } catch (error) {
        store.items.length = before.items;
        store.transactions.length = before.transactions;
        throw error;
      }
    }),
  };
  return { mockDb, store };
});

vi.mock("@/lib/db", () => ({ db: mockDb }));

import { buildCaptureTools } from "@/lib/ai/capture-tools";
import { triageChaosOutputSchema } from "@/lib/ai/output-schemas/core";
import { parseVietnameseAmount } from "@/lib/currency";

const tools = buildCaptureTools({ timezone: "Asia/Ho_Chi_Minh" });
type Entries = Parameters<NonNullable<typeof tools.triageChaos.execute>>[0]["entries"];

async function triage(entries: Entries): Promise<z.infer<typeof triageChaosOutputSchema>> {
  const raw = await tools.triageChaos.execute!(
    { entries },
    { toolCallId: "t", messages: [], context: {} },
  );
  return triageChaosOutputSchema.parse(raw);
}

describe("triageChaos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.items.length = 0;
    store.transactions.length = 0;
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
