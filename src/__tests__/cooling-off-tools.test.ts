import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockTrx, committed } = vi.hoisted(() => {
  const mockDb = {
    item: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    financeTransaction: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  // The interactive-transaction client: writes stay staged until the callback returns.
  const mockTrx = {
    item: { updateMany: vi.fn() },
    financeTransaction: { create: vi.fn() },
  };
  const committed: { transactions: unknown[]; itemUpdates: unknown[] } = {
    transactions: [],
    itemUpdates: [],
  };
  return { mockDb, mockTrx, committed };
});

vi.mock("@/lib/db", () => ({ db: mockDb }));
vi.mock("@/lib/services/life", () => ({ findCanonicalDomainId: async () => "dom-finance" }));

import { COOLING_OFF_PARKED_MESSAGE, buildCoolingOffTools } from "@/lib/ai/cooling-off-tools";
import type { LoggedTransaction } from "@/lib/ai/finance-transaction-tools";

const TOOL_CTX = { toolCallId: "t", messages: [], context: {} };
const NOW = new Date("2026-12-13T10:00:00Z");

function cartTool(collected?: LoggedTransaction[]) {
  const t = buildCoolingOffTools({
    source: "slack",
    defaultCurrency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    loggedTransactions: collected,
  }).manageCoolingOffCart;
  const execute = t.execute;
  if (!execute) throw new Error("manageCoolingOffCart execute is missing");
  return {
    schema: t.inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } },
    run: (input: Record<string, unknown>) =>
      execute(input as never, TOOL_CTX) as unknown as Promise<Record<string, unknown>>,
  };
}

function parkedItem(overrides: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  return {
    id: "item-1",
    type: "finance",
    status: "active",
    title: "Tai nghe",
    metadata: JSON.stringify({
      kind: "cooling_off",
      reason: "tai nghe cũ hơi rè",
      currency: "VND",
      coolingOffUntil: "2026-12-14T10:00:00.000Z",
      ...meta,
    }),
    ...overrides,
  };
}

describe("manageCoolingOffCart", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mockDb.item.create.mockImplementation(async ({ data }) => ({ id: "item-new", ...data }));
    committed.transactions = [];
    committed.itemUpdates = [];
    mockTrx.financeTransaction.create.mockImplementation(async ({ data }) => ({
      id: "tx-new",
      ...data,
    }));
    mockTrx.item.updateMany.mockResolvedValue({ count: 1 });
    mockDb.$transaction.mockImplementation(async (fn: (trx: typeof mockTrx) => unknown) => {
      const result = await fn(mockTrx); // a throw here commits nothing
      committed.transactions.push(
        ...mockTrx.financeTransaction.create.mock.results.map((r) => r.value),
      );
      committed.itemUpdates.push(...mockTrx.item.updateMany.mock.calls.map((c) => c[0]));
      return result;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("parks a finance Item with no due date and returns the fixed message", async () => {
    const res = await cartTool().run({
      action: "park",
      title: "Tai nghe",
      reason: "tai nghe cũ hơi rè",
      amountText: "2tr",
      hours: 48,
    });
    expect(res.message).toBe("Mình đã cất món này. Nếu ngày mai vẫn cần, bạn mở lại danh sách.");
    expect(res.message).toBe(COOLING_OFF_PARKED_MESSAGE);
    const data = mockDb.item.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      type: "finance",
      status: "active",
      commitment: "want",
      dueDate: null,
    });
    expect(JSON.parse(data.metadata)).toEqual({
      kind: "cooling_off",
      reason: "tai nghe cũ hơi rè",
      amount: 2_000_000,
      currency: "VND",
      coolingOffUntil: "2026-12-15T10:00:00.000Z",
    });
  });

  it("parks for 24 h by default and stores no amount for an unsure amountText", async () => {
    await cartTool().run({ action: "park", title: "Áo", reason: "đẹp", amountText: "45" });
    const meta = JSON.parse(mockDb.item.create.mock.calls[0]?.[0].data.metadata);
    expect(meta.coolingOffUntil).toBe("2026-12-14T10:00:00.000Z");
    expect(meta).not.toHaveProperty("amount");
  });

  it("rejects park without a reason at schema validation", () => {
    const { schema } = cartTool();
    expect(schema.safeParse({ action: "park", title: "Áo" }).success).toBe(false);
    expect(schema.safeParse({ action: "park", title: "Áo", reason: "  " }).success).toBe(false);
    expect(schema.safeParse({ action: "park", title: "Áo", reason: "đẹp" }).success).toBe(true);
    expect(schema.safeParse({ action: "drop" }).success).toBe(false);
  });

  it("lists only cooling-off Items and marks cooling around coolingOffUntil", async () => {
    mockDb.item.findMany.mockResolvedValue([
      parkedItem({ id: "a" }, { coolingOffUntil: "2026-12-13T10:00:01.000Z" }),
      parkedItem({ id: "b" }, { coolingOffUntil: "2026-12-13T10:00:00.000Z" }),
      parkedItem({ id: "c", metadata: JSON.stringify({ kind: "subscription" }) }),
    ]);
    const res = await cartTool().run({ action: "list" });
    expect(res.count).toBe(2);
    expect(
      (res.items as Array<{ id: string; cooling: boolean }>).map((i) => [i.id, i.cooling]),
    ).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });

  it("buys in one $transaction: one expense plus Item done, and fills the collector", async () => {
    mockDb.item.findUnique.mockResolvedValue(parkedItem({}, { amount: 2_000_000 }));
    const collected: LoggedTransaction[] = [];
    const res = await cartTool(collected).run({ action: "buy", itemId: "item-1" });
    expect(res.bought).toBe(true);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
    // Both writes go through the transaction client, never the root client.
    expect(mockDb.financeTransaction.create).not.toHaveBeenCalled();
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.item.updateMany).not.toHaveBeenCalled();
    expect(mockTrx.financeTransaction.create.mock.calls[0]?.[0].data).toMatchObject({
      kind: "expense",
      amount: 2_000_000,
      category: "Mua sắm",
      note: "Tai nghe",
      source: "slack",
    });
    const update = mockTrx.item.updateMany.mock.calls[0]?.[0];
    // Closes only a still-active Item
    expect(update.where).toEqual({ id: "item-1", status: "active" });
    expect(update.data.status).toBe("done");
    expect(JSON.parse(update.data.metadata).transactionId).toBe("tx-new");
    expect(committed.transactions).toHaveLength(1);
    expect(collected).toEqual([
      expect.objectContaining({
        id: "tx-new",
        kind: "expense",
        amount: 2_000_000,
        currency: "VND",
        category: "Mua sắm",
      }),
    ]);
  });

  it("rolls the expense back when the Item is no longer active at close (parallel buy)", async () => {
    mockDb.item.findUnique.mockResolvedValue(parkedItem({}, { amount: 2_000_000 }));
    mockTrx.item.updateMany.mockResolvedValue({ count: 0 });
    const collected: LoggedTransaction[] = [];
    const res = await cartTool(collected).run({ action: "buy", itemId: "item-1" });
    expect(res).toMatchObject({ ok: false, bought: false });
    expect(mockTrx.financeTransaction.create).toHaveBeenCalledTimes(1);
    expect(committed.transactions).toEqual([]);
    expect(committed.itemUpdates).toEqual([]);
    expect(collected).toEqual([]);
  });

  it("writes nothing for an unsure amountText, even with a parked price", async () => {
    mockDb.item.findUnique.mockResolvedValue(parkedItem({}, { amount: 2_000_000 }));
    const res = await cartTool().run({ action: "buy", itemId: "item-1", amountText: "45" });
    expect(res).toMatchObject({ ok: false, bought: false, needsConfirmation: true });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
    expect(mockTrx.financeTransaction.create).not.toHaveBeenCalled();
  });

  it("writes nothing when buying without any amount", async () => {
    mockDb.item.findUnique.mockResolvedValue(parkedItem());
    const res = await cartTool().run({ action: "buy", itemId: "item-1" });
    expect(res).toMatchObject({ bought: false });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
    expect(mockTrx.financeTransaction.create).not.toHaveBeenCalled();
    expect(mockDb.item.update).not.toHaveBeenCalled();
  });

  it("drops by archiving the Item", async () => {
    mockDb.item.findUnique.mockResolvedValue(parkedItem());
    const res = await cartTool().run({ action: "drop", itemId: "item-1" });
    expect(res.ok).toBe(true);
    expect(mockDb.item.update).toHaveBeenCalledWith({
      where: { id: "item-1" },
      data: { status: "archived" },
    });
  });

  it.each([
    ["done", parkedItem({ status: "done" }, { amount: 1 })],
    ["archived", parkedItem({ status: "archived" }, { amount: 1 })],
    ["another kind", parkedItem({ metadata: JSON.stringify({ kind: "subscription", amount: 1 }) })],
    ["missing", null],
  ])("buy/drop on a %s Item write nothing", async (_label, item) => {
    mockDb.item.findUnique.mockResolvedValue(item);
    const { run } = cartTool();
    expect(await run({ action: "buy", itemId: "item-1" })).toMatchObject({ ok: false });
    expect(await run({ action: "drop", itemId: "item-1" })).toMatchObject({ ok: false });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
    expect(mockTrx.financeTransaction.create).not.toHaveBeenCalled();
    expect(mockDb.item.update).not.toHaveBeenCalled();
  });
});
