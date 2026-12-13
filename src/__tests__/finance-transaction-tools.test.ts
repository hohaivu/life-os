import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    financeTransaction: { create: vi.fn(), findMany: vi.fn() },
    financeBudget: { findMany: vi.fn() },
  },
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));

import {
  buildFinanceTransactionTools,
  transactionSourceFor,
  type LoggedTransaction,
} from "@/lib/ai/finance-transaction-tools";
import { MAX_FINANCE_DECIMAL_AMOUNT } from "@/lib/finance-commitments";

const TOOL_CTX = { toolCallId: "t", messages: [], context: {} };

function logTool(source: string, loggedTransactions?: LoggedTransaction[]) {
  const tools = buildFinanceTransactionTools({
    defaultCurrency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    source,
    loggedTransactions,
  });
  const execute = tools.logFinanceTransaction.execute;
  if (!execute) throw new Error("logFinanceTransaction execute is missing");
  return (input: Record<string, unknown>) =>
    execute(input as never, TOOL_CTX) as unknown as Promise<Record<string, unknown>>;
}

describe("logFinanceTransaction amountText and source", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.financeTransaction.create.mockImplementation(async ({ data }) => ({
      id: "tx-new",
      ...data,
      currency: data.currency,
    }));
    mockDb.financeTransaction.findMany.mockResolvedValue([]);
    mockDb.financeBudget.findMany.mockResolvedValue([]);
  });

  it("maps the tool caller to a transaction source", () => {
    expect(transactionSourceFor("web")).toBe("chat");
    expect(transactionSourceFor("slack")).toBe("slack");
    expect(transactionSourceFor("mcp")).toBe("mcp");
  });

  it("parses a sure amountText, writes the source and fills the collector", async () => {
    const collected: LoggedTransaction[] = [];
    const res = await logTool(
      "slack",
      collected,
    )({
      kind: "expense",
      amountText: "45k",
      category: "Cà phê",
    });
    expect(res.logged).toBe(true);
    expect(mockDb.financeTransaction.create).toHaveBeenCalledTimes(1);
    expect(mockDb.financeTransaction.create.mock.calls[0]?.[0].data).toMatchObject({
      amount: 45000,
      source: "slack",
    });
    expect(collected).toEqual([
      expect.objectContaining({
        id: "tx-new",
        kind: "expense",
        amount: 45000,
        currency: "VND",
        category: "Cà phê",
      }),
    ]);
  });

  it("keeps a numeric amount and tags a web-agent row as chat", async () => {
    const res = await logTool("web")({ kind: "expense", amount: 300000, category: "Ăn uống" });
    expect(res.logged).toBe(true);
    expect(mockDb.financeTransaction.create.mock.calls[0]?.[0].data).toMatchObject({
      amount: 300000,
      source: "chat",
    });
  });

  it("asks for confirmation on an ambiguous amountText and writes nothing", async () => {
    const res = await logTool("slack")({ kind: "expense", amountText: "45", category: "Cà phê" });
    expect(res).toEqual({
      logged: false,
      needsConfirmation: true,
      amountText: "45",
      suggestedAmount: 45,
    });
    expect(mockDb.financeTransaction.create).not.toHaveBeenCalled();
  });

  it("writes nothing for both, neither, non-VND amountText, or an out-of-range amount", async () => {
    const run = logTool("slack");
    expect(await run({ kind: "expense", amount: 1, amountText: "45k", category: "X" })).toEqual(
      expect.objectContaining({ logged: false }),
    );
    expect(await run({ kind: "expense", category: "X" })).toEqual(
      expect.objectContaining({ logged: false }),
    );
    expect(
      await run({ kind: "expense", amountText: "45k", currency: "USD", category: "X" }),
    ).toEqual(expect.objectContaining({ logged: false }));
    await expect(
      run({ kind: "expense", amount: MAX_FINANCE_DECIMAL_AMOUNT + 1, category: "X" }),
    ).rejects.toThrow();
    await expect(run({ kind: "expense", amount: 1.234, category: "X" })).rejects.toThrow();
    expect(mockDb.financeTransaction.create).not.toHaveBeenCalled();
  });
});
