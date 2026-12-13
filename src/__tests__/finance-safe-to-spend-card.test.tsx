import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { FinanceInstallmentsCard } from "@/components/life-os/finance-installments-card";
import { FinanceSafeToSpendCard } from "@/components/life-os/finance-safe-to-spend-card";
import {
  buildSafeToSpendSavePlan,
  draftFromFinanceAccount,
  draftFromSafeToSpendSettings,
} from "@/components/life-os/finance-safe-to-spend-setup";
import { formatCurrency } from "@/lib/currency";
import { formatSafeToSpendMessage, type SafeToSpendResult } from "@/lib/finance-safe-to-spend";
import { qk, type FinanceAccountDTO, type FinanceInstallmentItem } from "@/lib/hooks";

function makeSafeToSpendFixture(overrides: Partial<SafeToSpendResult> = {}): SafeToSpendResult {
  return {
    status: "ok",
    missing: [],
    currency: "VND",
    today: "2026-12-15",
    nextPayday: "2026-12-25",
    daysUntilPayday: 10,
    available: {
      accountsTotal: 7_000_000,
      sinceUpdateNet: 0,
      total: 7_000_000,
      anchor: "2026-12-14T10:00:00.000Z",
    },
    commitments: {
      subscriptions: [],
      installments: [
        {
          id: "inst-headphones",
          title: "Tai nghe",
          provider: "SPayLater",
          monthlyAmount: 400_000,
          periodsDue: 1,
          dueBeforePayday: 400_000,
          obligationTotal: 1_200_000,
          fee: 60_000,
          remainingAmount: 1_200_000,
          months: 3,
        },
        {
          id: "inst-washer",
          title: "Máy giặt",
          provider: null,
          monthlyAmount: 500_000,
          periodsDue: 0,
          dueBeforePayday: 0,
          obligationTotal: 1_000_000,
          fee: 0,
          remainingAmount: 1_000_000,
          months: 2,
        },
      ],
      total: 3_000_000,
    },
    essentials: {
      perDay: 100_000,
      total: 1_000_000,
    },
    minimumBuffer: 2_000_000,
    safeToSpend: 1_000_000,
    perDay: 100_000,
    purchaseAmount: null,
    afterPurchase: null,
    settings: {
      paydayDayOfMonth: 25,
      essentialsPerDay: 100_000,
      minimumBuffer: 2_000_000,
    },
    skipped: {
      otherCurrencyAccounts: 0,
      otherCurrencyTransactions: 0,
      otherCurrencySubscriptions: 0,
      otherCurrencyInstallments: 0,
      undatedSubscriptions: 0,
    },
    ...overrides,
  };
}

function renderWithSeededSafeToSpend(
  node: React.ReactNode,
  fixture: SafeToSpendResult | null,
): string {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        retry: false,
      },
    },
  });
  if (fixture !== null) {
    qc.setQueryData(qk.safeToSpend(), fixture);
  }
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

function assertNoDestructiveOrBannedCopy(html: string) {
  expect(html).not.toMatch(/text-red|bg-red|destructive|rose/i);
  const lowered = html.toLowerCase();
  for (const banned of ["vượt", "cảnh báo", "quá tay"]) {
    expect(lowered).not.toContain(banned);
  }
}

describe("FinanceSafeToSpendCard SSR markup", () => {
  it("renders ok state using formatSafeToSpendMessage, breakdown rows, and update button", () => {
    const fixture = makeSafeToSpendFixture();
    const html = renderWithSeededSafeToSpend(<FinanceSafeToSpendCard />, fixture);

    expect(html).toContain("Chi tiêu linh hoạt");
    expect(html).toContain(formatSafeToSpendMessage(fixture));
    expect(html).toContain("Xem cách tính");
    expect(html).toContain("Tiền hiện có (tài khoản + giao dịch từ lần cập nhật)");
    expect(html).toContain(formatCurrency(7_000_000, "VND"));
    expect(html).toContain("Khoản cố định đến kỳ lương");
    expect(html).toContain(formatCurrency(3_000_000, "VND"));
    expect(html).toContain(`Chi thiết yếu (${formatCurrency(100_000, "VND")} × 10 ngày)`);
    expect(html).toContain("Khoản đệm");
    expect(html).toContain(formatCurrency(2_000_000, "VND"));
    expect(html).toContain("Cập nhật số dư");
    expect(html).not.toContain("Xem các khoản này");
    expect(html).not.toContain("Thiết lập");
  });

  it("renders short state without any red/destructive class or face-threatening wording", () => {
    const fixture = makeSafeToSpendFixture({
      status: "short",
      available: {
        accountsTotal: 4_500_000,
        sinceUpdateNet: 0,
        total: 4_500_000,
        anchor: "2026-12-14T10:00:00.000Z",
      },
      minimumBuffer: 1_000_000,
      safeToSpend: -500_000,
      perDay: 0,
      settings: {
        paydayDayOfMonth: 25,
        essentialsPerDay: 100_000,
        minimumBuffer: 1_000_000,
      },
    });

    const html = renderWithSeededSafeToSpend(<FinanceSafeToSpendCard />, fixture);

    expect(html).toContain(formatSafeToSpendMessage(fixture));
    expect(html).toContain("Xem cách tính");
    expect(html).toContain("Xem các khoản này");
    expect(html).toContain("Cập nhật số dư");
    assertNoDestructiveOrBannedCopy(html);
  });

  it("renders needs_setup state calmly with primary setup action and no breakdown", () => {
    const fixture = makeSafeToSpendFixture({
      status: "needs_setup",
      missing: ["accounts", "payday"],
      nextPayday: null,
      daysUntilPayday: null,
      available: {
        accountsTotal: 0,
        sinceUpdateNet: 0,
        total: 0,
        anchor: null,
      },
      commitments: {
        subscriptions: [],
        installments: [],
        total: 0,
      },
      essentials: {
        perDay: 0,
        total: 0,
      },
      minimumBuffer: 0,
      safeToSpend: null,
      perDay: null,
      settings: {
        paydayDayOfMonth: null,
        essentialsPerDay: 0,
        minimumBuffer: 0,
      },
    });

    const html = renderWithSeededSafeToSpend(<FinanceSafeToSpendCard />, fixture);

    expect(html).toContain(formatSafeToSpendMessage(fixture));
    expect(html).toContain("Thiết lập");
    expect(html).not.toContain("Xem cách tính");
    assertNoDestructiveOrBannedCopy(html);
  });
});

describe("FinanceInstallmentsCard BNPL total and held amount", () => {
  const installments: FinanceInstallmentItem[] = [
    {
      id: "inst-headphones",
      title: "Tai nghe",
      provider: "SPayLater",
      total: 1_140_000,
      months: 3,
      paidCount: 0,
      remainingCount: 3,
      monthlyAmount: 400_000,
      remainingAmount: 1_200_000,
      fee: 60_000,
      obligationTotal: 1_200_000,
      currency: "VND",
      startDate: "2026-12-20T00:00:00.000Z",
      dueDate: "2026-12-20T00:00:00.000Z",
    },
    {
      id: "inst-washer",
      title: "Máy giặt",
      provider: null,
      total: 1_000_000,
      months: 2,
      paidCount: 0,
      remainingCount: 2,
      monthlyAmount: 500_000,
      remainingAmount: 1_000_000,
      fee: 0,
      obligationTotal: 1_000_000,
      currency: "VND",
      startDate: "2027-01-15T00:00:00.000Z",
      dueDate: "2027-01-15T00:00:00.000Z",
    },
  ];

  it("renders BNPL total with fee only when fee > 0 and shows held amount when dueBeforePayday > 0", () => {
    const html = renderWithSeededSafeToSpend(
      <FinanceInstallmentsCard
        installments={installments}
        financeItems={[]}
        displayCurrency="VND"
        defaultOccurredAt="2026-12-15T00:00:00.000Z"
        status="ready"
        onOpenDetail={() => {}}
      />,
      makeSafeToSpendFixture(),
    );

    expect(html).toContain(
      `3 kỳ × ${formatCurrency(400_000, "VND")} = ${formatCurrency(1_200_000, "VND")} (gồm phí ${formatCurrency(60_000, "VND")})`,
    );
    expect(html).toContain(`Đã giữ ${formatCurrency(400_000, "VND")} cho kỳ này`);
    expect(html).toContain(
      `2 kỳ × ${formatCurrency(500_000, "VND")} = ${formatCurrency(1_000_000, "VND")}`,
    );

    // Fee note and held line appear only for Tai nghe (not Máy giặt)
    expect(html.match(/gồm phí/g)?.length).toBe(1);
    expect(html.match(/Đã giữ/g)?.length).toBe(1);
  });

  it("omits the held amount line when Safe-to-Spend has no data", () => {
    const html = renderWithSeededSafeToSpend(
      <FinanceInstallmentsCard
        installments={installments}
        financeItems={[]}
        displayCurrency="VND"
        defaultOccurredAt="2026-12-15T00:00:00.000Z"
        status="ready"
        onOpenDetail={() => {}}
      />,
      null,
    );

    expect(html).toContain(
      `3 kỳ × ${formatCurrency(400_000, "VND")} = ${formatCurrency(1_200_000, "VND")} (gồm phí ${formatCurrency(60_000, "VND")})`,
    );
    expect(html).not.toContain("Đã giữ");
  });
});

describe("buildSafeToSpendSavePlan idempotency and validation", () => {
  const initialAccounts: FinanceAccountDTO[] = [
    {
      id: "acc-cash",
      name: "Ví tiền mặt",
      type: "cash",
      balance: 2_000_000,
      currency: "VND",
      balanceAsOf: "2026-12-14T10:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-14T10:00:00.000Z",
    },
    {
      id: "acc-credit",
      name: "Thẻ tín dụng",
      type: "credit",
      balance: -1_500_000,
      currency: "VND",
      balanceAsOf: "2026-12-14T10:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-14T10:00:00.000Z",
    },
  ];
  const initialSettings = {
    paydayDayOfMonth: 25,
    essentialsPerDay: 100_000,
    minimumBuffer: 1_000_000,
  };

  it("sends no account PATCH and no settings PATCH when nothing changed (including signed credit balance)", () => {
    const plan = buildSafeToSpendSavePlan({
      initialAccounts,
      draftAccounts: initialAccounts.map(draftFromFinanceAccount),
      initialSettings,
      draftSettings: draftFromSafeToSpendSettings(initialSettings),
      currency: "VND",
    });

    expect(plan).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [],
        settingsPatch: null,
      },
    });
  });

  it("omits balance from PATCH when only name changes so balanceAsOf stays untouched", () => {
    const drafts = initialAccounts.map(draftFromFinanceAccount);
    drafts[0] = { ...drafts[0], name: "Ví cá nhân" };

    const plan = buildSafeToSpendSavePlan({
      initialAccounts,
      draftAccounts: drafts,
      initialSettings,
      draftSettings: draftFromSafeToSpendSettings(initialSettings),
      currency: "VND",
    });

    expect(plan).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [{ id: "acc-cash", body: { name: "Ví cá nhân" } }],
        settingsPatch: null,
      },
    });
  });

  it("patches only changed balance and creates new accounts", () => {
    const drafts = [
      ...initialAccounts.map(draftFromFinanceAccount),
      {
        id: "new-1",
        name: "Ngân hàng",
        type: "bank" as const,
        balance: "5000000",
        isNew: true,
      },
    ];
    drafts[1] = { ...drafts[1], balance: "2000000" };

    const settingsDraft = {
      ...draftFromSafeToSpendSettings(initialSettings),
      minimumBuffer: "1500000",
    };

    const plan = buildSafeToSpendSavePlan({
      initialAccounts,
      draftAccounts: drafts,
      initialSettings,
      draftSettings: settingsDraft,
      currency: "VND",
    });

    expect(plan).toEqual({
      ok: true,
      plan: {
        creates: [
          {
            name: "Ngân hàng",
            type: "bank",
            balance: 5_000_000,
            currency: "VND",
          },
        ],
        patches: [{ id: "acc-credit", body: { balance: 2_000_000 } }],
        settingsPatch: { minimumBuffer: 1_500_000 },
      },
    });
  });

  it("enforces zod bounds for payday (1-31) and non-negative amounts", () => {
    const baseDraftAccounts = initialAccounts.map(draftFromFinanceAccount);
    const baseSettings = draftFromSafeToSpendSettings(initialSettings);

    for (const badPayday of ["0", "32", "15.5", "-1"]) {
      const res = buildSafeToSpendSavePlan({
        initialAccounts,
        draftAccounts: baseDraftAccounts,
        initialSettings,
        draftSettings: { ...baseSettings, paydayDayOfMonth: badPayday },
        currency: "VND",
      });
      expect(res.ok).toBe(false);
    }

    expect(
      buildSafeToSpendSavePlan({
        initialAccounts,
        draftAccounts: baseDraftAccounts,
        initialSettings,
        draftSettings: { ...baseSettings, essentialsPerDay: "-100" },
        currency: "VND",
      }).ok,
    ).toBe(false);

    expect(
      buildSafeToSpendSavePlan({
        initialAccounts,
        draftAccounts: baseDraftAccounts,
        initialSettings,
        draftSettings: { ...baseSettings, minimumBuffer: "-1" },
        currency: "VND",
      }).ok,
    ).toBe(false);

    expect(
      buildSafeToSpendSavePlan({
        initialAccounts,
        draftAccounts: [{ ...baseDraftAccounts[0], balance: "-500" }],
        initialSettings,
        draftSettings: baseSettings,
        currency: "VND",
      }).ok,
    ).toBe(false);

    // Clearing payday to empty string maps to null; 0 amounts are valid
    const cleared = buildSafeToSpendSavePlan({
      initialAccounts,
      draftAccounts: [{ ...baseDraftAccounts[0], balance: "0" }],
      initialSettings,
      draftSettings: {
        paydayDayOfMonth: "",
        essentialsPerDay: "0",
        minimumBuffer: "0",
      },
      currency: "VND",
    });
    expect(cleared).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [{ id: "acc-cash", body: { balance: 0 } }],
        settingsPatch: {
          paydayDayOfMonth: null,
          essentialsPerDay: 0,
          minimumBuffer: 0,
        },
      },
    });
  });
});
