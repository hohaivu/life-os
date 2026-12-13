import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { FinanceInstallmentsCard } from "@/components/life-os/finance-installments-card";
import { FinanceOverview } from "@/components/life-os/finance-overview";
import {
  FinanceSafeToSpendCard,
  focusFinanceCommitmentsRegion,
} from "@/components/life-os/finance-safe-to-spend-card";
import {
  buildSafeToSpendSavePlan,
  draftFromFinanceAccount,
  draftFromSafeToSpendSettings,
  formatSafeToSpendMutationError,
  SafeToSpendAccountRow,
} from "@/components/life-os/finance-safe-to-spend-setup";
import { formatCurrency } from "@/lib/currency";
import { formatSafeToSpendMessage, type SafeToSpendResult } from "@/lib/finance-safe-to-spend";
import {
  ApiFetchError,
  qk,
  type FinanceAccountDTO,
  type FinanceInstallmentItem,
} from "@/lib/hooks";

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
        deletes: [],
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
        deletes: [],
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
        currency: "VND",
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
            draftId: "new-1",
            body: {
              name: "Ngân hàng",
              type: "bank",
              balance: 5_000_000,
              currency: "VND",
            },
          },
        ],
        patches: [{ id: "acc-credit", body: { balance: 2_000_000 } }],
        deletes: [],
        settingsPatch: { minimumBuffer: 1_500_000 },
      },
    });
  });

  it("enforces zod bounds for payday (1-31), non-negative liability/settings amounts, and signed bank balances", () => {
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

    // Liability rows still enforce >= 0
    expect(
      buildSafeToSpendSavePlan({
        initialAccounts,
        draftAccounts: [{ ...baseDraftAccounts[1], balance: "-500" }],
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
        deletes: [],
        settingsPatch: {
          paydayDayOfMonth: null,
          essentialsPerDay: 0,
          minimumBuffer: 0,
        },
      },
    });
  });

  it("preserves per-account currency and negative bank/cash balances during payday-only and signed edits", () => {
    const mixedAccounts: FinanceAccountDTO[] = [
      {
        id: "acc-usd",
        name: "USD Checking",
        type: "bank",
        balance: 12.34,
        currency: "USD",
        balanceAsOf: "2026-12-14T10:00:00.000Z",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
      {
        id: "acc-overdraft",
        name: "Tài khoản thấu chi",
        type: "bank",
        balance: -500_000,
        currency: "VND",
        balanceAsOf: "2026-12-14T10:00:00.000Z",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
    ];

    const drafts = mixedAccounts.map(draftFromFinanceAccount);
    expect(drafts[0]).toMatchObject({ currency: "USD", balance: "12.34" });
    expect(drafts[1]).toMatchObject({ currency: "VND", balance: "-500000" });

    const paydayOnly = buildSafeToSpendSavePlan({
      initialAccounts: mixedAccounts,
      draftAccounts: drafts,
      initialSettings,
      draftSettings: {
        ...draftFromSafeToSpendSettings(initialSettings),
        paydayDayOfMonth: "28",
      },
      currency: "VND",
    });
    expect(paydayOnly).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [],
        deletes: [],
        settingsPatch: { paydayDayOfMonth: 28 },
      },
    });

    const signedEdit = buildSafeToSpendSavePlan({
      initialAccounts: mixedAccounts,
      draftAccounts: [drafts[0], { ...drafts[1], balance: "-250000" }],
      initialSettings,
      draftSettings: draftFromSafeToSpendSettings(initialSettings),
      currency: "VND",
    });
    expect(signedEdit).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [{ id: "acc-overdraft", body: { balance: -250_000 } }],
        deletes: [],
        settingsPatch: null,
      },
    });
  });

  it("diffs against seeded snapshot without leaking stale balances and stages deletions for save", () => {
    const seededSnapshot: FinanceAccountDTO[] = [
      {
        id: "acc-a",
        name: "Ngân hàng A",
        type: "bank",
        balance: 1_000_000,
        currency: "VND",
        balanceAsOf: "2026-12-14T10:00:00.000Z",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
      {
        id: "acc-b",
        name: "Ví B",
        type: "cash",
        balance: 500_000,
        currency: "VND",
        balanceAsOf: "2026-12-14T10:00:00.000Z",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
    ];

    const drafts = seededSnapshot.map(draftFromFinanceAccount);
    drafts[0] = { ...drafts[0], name: "Ngân hàng A mới" };
    // Even if a user cleared balance before marking delete, staged deletion skips validation
    drafts[1] = { ...drafts[1], balance: "", pendingDelete: true };

    const plan = buildSafeToSpendSavePlan({
      initialAccounts: seededSnapshot,
      draftAccounts: drafts,
      initialSettings,
      draftSettings: draftFromSafeToSpendSettings(initialSettings),
      currency: "VND",
    });

    expect(plan).toEqual({
      ok: true,
      plan: {
        creates: [],
        patches: [{ id: "acc-a", body: { name: "Ngân hàng A mới" } }],
        deletes: ["acc-b"],
        settingsPatch: null,
      },
    });
  });
});

describe("SafeToSpendAccountRow per-currency, signed inputs, and staged delete", () => {
  const noop = () => {};

  it("renders stored USD currency step/unit/aria-label even when card currency is VND, and allows negative bank balances", () => {
    const usdBankHtml = renderToStaticMarkup(
      <SafeToSpendAccountRow
        draft={{
          id: "acc-usd",
          name: "US Bank",
          type: "bank",
          currency: "USD",
          balance: "12.34",
        }}
        fallbackCurrency="VND"
        isBusy={false}
        onUpdate={noop}
        onDelete={noop}
        onUndoDelete={noop}
      />,
    );

    expect(usdBankHtml).toContain('step="0.01"');
    expect(usdBankHtml).toContain('inputMode="decimal"');
    expect(usdBankHtml).not.toContain('min="0"');
    expect(usdBankHtml).toContain('aria-label="Số dư US Bank (USD)"');
    expect(usdBankHtml).toContain(">USD<");
    expect(usdBankHtml).not.toContain(">VND<");

    const vndNegativeBankHtml = renderToStaticMarkup(
      <SafeToSpendAccountRow
        draft={{
          id: "acc-neg",
          name: "Thấu chi",
          type: "bank",
          currency: "VND",
          balance: "-500000",
        }}
        fallbackCurrency="VND"
        isBusy={false}
        onUpdate={noop}
        onDelete={noop}
        onUndoDelete={noop}
      />,
    );

    expect(vndNegativeBankHtml).toContain('step="1"');
    expect(vndNegativeBankHtml).not.toContain('min="0"');
    expect(vndNegativeBankHtml).toContain(">VND<");

    const creditHtml = renderToStaticMarkup(
      <SafeToSpendAccountRow
        draft={{
          id: "acc-credit",
          name: "Thẻ tín dụng",
          type: "credit",
          currency: "VND",
          balance: "1500000",
        }}
        fallbackCurrency="VND"
        isBusy={false}
        onUpdate={noop}
        onDelete={noop}
        onUndoDelete={noop}
      />,
    );

    expect(creditHtml).toContain('min="0"');
    expect(creditHtml).toContain('aria-label="Số dư Thẻ tín dụng (VND nợ)"');
    expect(creditHtml).toContain("VND nợ");
  });

  it("renders calm staged-delete confirmation with account name, transaction-link notice, and undo action", () => {
    const deleteHtml = renderToStaticMarkup(
      <SafeToSpendAccountRow
        draft={{
          id: "acc-1",
          name: "Ví phụ",
          type: "cash",
          currency: "VND",
          balance: "100000",
          pendingDelete: true,
        }}
        fallbackCurrency="VND"
        isBusy={false}
        onUpdate={noop}
        onDelete={noop}
        onUndoDelete={noop}
      />,
    );

    expect(deleteHtml).toContain("Ví phụ");
    expect(deleteHtml).toContain("Các giao dịch đã ghi vẫn được giữ nguyên nhưng sẽ bỏ liên kết");
    expect(deleteHtml).toContain("Hoàn tác");
    assertNoDestructiveOrBannedCopy(deleteHtml);
  });
});

describe("formatSafeToSpendMutationError", () => {
  it("maps 401 and raw JSON Unauthorized responses to a calm Vietnamese sign-in prompt without raw JSON", () => {
    const fromFetch = formatSafeToSpendMutationError(
      new ApiFetchError(401, '{"error":"Unauthorized"}', "Unauthorized"),
    );
    expect(fromFetch.needsSignIn).toBe(true);
    expect(fromFetch.message).toContain("đăng nhập lại");
    expect(fromFetch.message).not.toContain("{");
    assertNoDestructiveOrBannedCopy(fromFetch.message);

    const fromRawJson = formatSafeToSpendMutationError(new Error('{"error":"Unauthorized"}'));
    expect(fromRawJson).toEqual(fromFetch);

    const badRequest = formatSafeToSpendMutationError(
      new ApiFetchError(400, '{"error":"Invalid input"}', "Bad Request"),
    );
    expect(badRequest.needsSignIn).toBeUndefined();
    expect(badRequest.message).not.toContain("{");
    assertNoDestructiveOrBannedCopy(badRequest.message);

    const serverError = formatSafeToSpendMutationError(
      new ApiFetchError(500, '{"error":"Internal error"}', "Internal Server Error"),
    );
    expect(serverError.message).not.toContain("{");
    assertNoDestructiveOrBannedCopy(serverError.message);

    const networkError = formatSafeToSpendMutationError(new TypeError("Failed to fetch"));
    expect(networkError.message).not.toContain("fetch");
    assertNoDestructiveOrBannedCopy(networkError.message);
  });
});

describe("Shortfall commitments navigation focus", () => {
  it("scrolls to #finance-commitments and moves keyboard focus to the commitments region", () => {
    const calls: string[] = [];
    const scrollIntoView = vi.fn(() => {
      calls.push("scrollIntoView");
    });
    const focus = vi.fn(() => {
      calls.push("focus");
    });
    const region = { scrollIntoView, focus } as unknown as HTMLElement;
    const mockDoc = {
      getElementById: vi.fn((id: string) => (id === "finance-commitments" ? region : null)),
    };

    expect(focusFinanceCommitmentsRegion(mockDoc)).toBe(true);
    expect(mockDoc.getElementById).toHaveBeenCalledWith("finance-commitments");
    expect(calls).toEqual(["scrollIntoView", "focus"]);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("renders #finance-commitments as a named focusable region in FinanceOverview", () => {
    const html = renderWithSeededSafeToSpend(<FinanceOverview />, makeSafeToSpendFixture());
    expect(html).toContain('id="finance-commitments"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-label="Các khoản cố định và trả góp"');
  });
});
