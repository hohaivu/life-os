import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface StoredAccount {
  id: string;
  name: string;
  type: string;
  balance: number;
  currency: string;
  balanceAsOf: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTx {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  category: string;
  note: string | null;
  occurredAt: Date;
}

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    financeAccount: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    financeTransaction: {
      findMany: vi.fn(),
    },
    item: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

import { buildFinanceTransactionTools } from "@/lib/ai/finance-transaction-tools";
import { buildSafeToSpendTools } from "@/lib/ai/safe-to-spend-tools";

const TOOL_CTX = { toolCallId: "t", messages: [], context: {} };

async function runTool<TInput, TResult>(
  toolObj: {
    execute?: (input: TInput, options: typeof TOOL_CTX) => TResult;
  },
  input: TInput,
): Promise<Exclude<Awaited<TResult>, AsyncIterable<unknown>>> {
  if (!toolObj.execute) {
    throw new Error("Tool execute handler is missing");
  }
  const resolved = await toolObj.execute(input, TOOL_CTX);
  if (resolved && typeof resolved === "object" && Symbol.asyncIterator in resolved) {
    throw new Error("Unexpected AsyncIterable tool result");
  }
  return resolved as Exclude<Awaited<TResult>, AsyncIterable<unknown>>;
}

describe("Safe-to-Spend & transaction search AI tools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
  });

  it("findFinanceTransactions filters case-insensitively on note/category, kind, sinceDays, and limit", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T12:00:00.000Z"));
      const txs: StoredTx[] = [
        {
          id: "tx-old",
          kind: "expense",
          amount: 500_000,
          currency: "VND",
          category: "Ăn uống",
          note: "ứng cả bàn 45 days ago",
          occurredAt: new Date("2026-10-20T12:00:00.000Z"),
        },
        {
          id: "tx-dinner-1",
          kind: "expense",
          amount: 1_200_000,
          currency: "VND",
          category: "Ăn uống",
          note: "Lẩu Haidilao - Ứng cả bàn",
          occurredAt: new Date("2026-12-14T12:00:00.000Z"),
        },
        {
          id: "tx-cat-match",
          kind: "expense",
          amount: 120_000,
          currency: "VND",
          category: "Cà phê Bàn làm việc",
          note: "Latte",
          occurredAt: new Date("2026-12-15T08:00:00.000Z"),
        },
        {
          id: "tx-income",
          kind: "income",
          amount: 1_000_000,
          currency: "VND",
          category: "Lương",
          note: "bàn giao dự án",
          occurredAt: new Date("2026-12-15T10:00:00.000Z"),
        },
      ];

      mockDb.financeTransaction.findMany.mockImplementation(
        async ({
          where,
          orderBy,
          take,
        }: {
          where?: {
            occurredAt?: { gte?: Date };
            kind?: string;
            OR?: Array<{
              note?: { contains?: string };
              category?: { contains?: string };
            }>;
          };
          orderBy?: { occurredAt?: "asc" | "desc" };
          take?: number;
        }) => {
          const filtered = txs.filter((tx) => {
            if (where?.occurredAt?.gte && tx.occurredAt < where.occurredAt.gte) return false;
            if (where?.kind && tx.kind !== where.kind) return false;
            if (where?.OR?.length) {
              const kw = (where.OR[0]?.note?.contains ?? "").toLowerCase();
              const inNote = (tx.note ?? "").toLowerCase().includes(kw);
              const inCat = tx.category.toLowerCase().includes(kw);
              if (!inNote && !inCat) return false;
            }
            return true;
          });
          if (orderBy?.occurredAt === "desc") {
            filtered.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
          }
          return take ? filtered.slice(0, take) : filtered;
        },
      );

      const tools = buildFinanceTransactionTools({
        defaultCurrency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
      });

      const found = await runTool(tools.findFinanceTransactions, {
        query: "bàn",
        kind: "expense",
        sinceDays: 30,
        limit: 1,
      });
      expect(found.count).toBe(1);
      expect(found.transactions[0]).toEqual({
        id: "tx-cat-match",
        kind: "expense",
        amount: 120_000,
        currency: "VND",
        category: "Cà phê Bàn làm việc",
        note: "Latte",
        occurredAt: "2026-12-15T08:00:00.000Z",
      });

      const bothExpenses = await runTool(tools.findFinanceTransactions, {
        query: "bàn",
        kind: "expense",
      });
      expect(bothExpenses.transactions.map((t) => t.id)).toEqual(["tx-cat-match", "tx-dinner-1"]);

      const wideWindow = await runTool(tools.findFinanceTransactions, {
        query: "bàn",
        sinceDays: 90,
        limit: 10,
      });
      expect(wideWindow.transactions.map((t) => t.id)).toEqual([
        "tx-income",
        "tx-cat-match",
        "tx-dinner-1",
        "tx-old",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("manageSafeToSpendSetup merges settings idempotently and updates balanceAsOf only on balance change", async () => {
    let storedSetting = JSON.stringify({
      aiEnabled: true,
      aiSmartInbox: true,
      aiProvider: "anthropic",
      aiApiKey: "enc:do-not-touch",
      aiBaseUrl: "",
      aiModel: "claude-sonnet-4-5",
      qrLoginEnabled: true,
      notificationsEnabled: false,
      currency: "USD",
      timezone: "Asia/Ho_Chi_Minh",
    });

    mockDb.setting.findUnique.mockImplementation(async () => ({
      id: "prefs-user-1",
      value: storedSetting,
    }));
    mockDb.setting.upsert.mockImplementation(async ({ update }: { update: { value: string } }) => {
      storedSetting = update.value;
      return { id: "prefs-user-1", value: storedSetting };
    });

    const accounts = new Map<string, StoredAccount>();
    let seq = 0;

    mockDb.financeAccount.findMany.mockImplementation(async () => Array.from(accounts.values()));
    mockDb.financeAccount.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => accounts.get(where.id) ?? null,
    );
    mockDb.financeAccount.create.mockImplementation(
      async ({
        data,
      }: {
        data: { name: string; type: string; balance: number; currency: string };
      }) => {
        const createdAt = new Date("2026-12-10T00:00:00.000Z");
        const acc: StoredAccount = {
          id: `acc-${++seq}`,
          name: data.name,
          type: data.type,
          balance: data.balance,
          currency: data.currency,
          balanceAsOf: createdAt,
          createdAt,
          updatedAt: createdAt,
        };
        accounts.set(acc.id, acc);
        return acc;
      },
    );
    mockDb.financeAccount.update.mockImplementation(
      async ({ where, data }: { where: { id: string }; data: Partial<StoredAccount> }) => {
        const existing = accounts.get(where.id)!;
        const updated: StoredAccount = {
          ...existing,
          ...data,
          updatedAt: new Date("2026-12-15T00:00:00.000Z"),
        };
        accounts.set(where.id, updated);
        return updated;
      },
    );
    mockDb.financeAccount.delete.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        const existing = accounts.get(where.id)!;
        accounts.delete(where.id);
        return existing;
      },
    );

    const tools = buildSafeToSpendTools({
      defaultCurrency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });

    const settings1 = await runTool(tools.manageSafeToSpendSetup, {
      action: "updateSettings",
      paydayDayOfMonth: 25,
      essentialsPerDay: 100_000,
      minimumBuffer: 2_000_000,
    });
    const snapshotAfterFirst = storedSetting;
    const settings2 = await runTool(tools.manageSafeToSpendSetup, {
      action: "updateSettings",
      paydayDayOfMonth: 25,
      essentialsPerDay: 100_000,
      minimumBuffer: 2_000_000,
    });

    expect(settings1).toEqual(settings2);
    expect(storedSetting).toBe(snapshotAfterFirst);
    const parsedPrefs = JSON.parse(storedSetting) as Record<string, unknown>;
    expect(parsedPrefs.aiProvider).toBe("anthropic");
    expect(parsedPrefs.currency).toBe("USD");
    expect(parsedPrefs.aiApiKey).toBe("enc:do-not-touch");

    const created = await runTool(tools.manageSafeToSpendSetup, {
      action: "createAccount",
      name: "TPBank",
      type: "bank",
      balance: 8_000_000,
    });
    expect(created).toMatchObject({
      action: "createAccount",
      account: {
        id: "acc-1",
        name: "TPBank",
        balance: 8_000_000,
        balanceAsOf: "2026-12-10T00:00:00.000Z",
      },
    });

    const renamed = await runTool(tools.manageSafeToSpendSetup, {
      action: "updateAccount",
      accountId: "acc-1",
      name: "TPBank Main",
    });
    expect(renamed).toMatchObject({
      action: "updateAccount",
      account: {
        id: "acc-1",
        name: "TPBank Main",
        balance: 8_000_000,
        balanceAsOf: "2026-12-10T00:00:00.000Z",
      },
    });

    const rebalanced = await runTool(tools.manageSafeToSpendSetup, {
      action: "updateAccount",
      accountId: "acc-1",
      balance: 9_000_000,
    });
    expect(
      new Date((rebalanced as { account: { balanceAsOf: string } }).account.balanceAsOf).getTime(),
    ).toBeGreaterThan(new Date("2026-12-10T00:00:00.000Z").getTime());

    const listed = await runTool(tools.manageSafeToSpendSetup, {
      action: "listAccounts",
    });
    expect(listed).toMatchObject({ action: "listAccounts", count: 1 });

    // Switch currency back to VND for getSafeToSpend check
    storedSetting = JSON.stringify({
      ...parsedPrefs,
      currency: "VND",
    });
    mockDb.financeTransaction.findMany.mockResolvedValueOnce([]);
    mockDb.item.findMany.mockResolvedValueOnce([]);

    const safeResult = await runTool(tools.getSafeToSpend, { purchaseAmount: 500_000 });
    expect(safeResult.status).toBe("ok");
    expect(safeResult.message).toContain("bạn");

    const deleted = await runTool(tools.manageSafeToSpendSetup, {
      action: "deleteAccount",
      accountId: "acc-1",
    });
    expect(deleted).toMatchObject({ action: "deleteAccount", deleted: true });
  });
});
