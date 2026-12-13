import { describe, expect, it } from "vite-plus/test";
import {
  computeSafeToSpend,
  formatSafeToSpendMessage,
  resolveBillSplitRepayment,
  type SafeToSpendResult,
} from "@/lib/finance-safe-to-spend";
import type { FinanceInstallmentItem, FinanceSubscriptionItem } from "@/types/life-os";

function makeSubscription(
  overrides: Partial<FinanceSubscriptionItem> = {},
): FinanceSubscriptionItem {
  return {
    id: "sub-1",
    title: "Internet",
    category: "Hóa đơn",
    amount: 1_000_000,
    currency: "VND",
    recurringRule: "monthly",
    monthlyEquivalent: 1_000_000,
    dueDate: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeInstallment(overrides: Partial<FinanceInstallmentItem> = {}): FinanceInstallmentItem {
  return {
    id: "inst-1",
    title: "SPayLater Laptop",
    provider: "SPayLater",
    total: 6_000_000,
    months: 3,
    paidCount: 0,
    remainingCount: 3,
    monthlyAmount: 2_000_000,
    remainingAmount: 6_000_000,
    fee: 0,
    obligationTotal: 6_000_000,
    currency: "VND",
    startDate: "2026-12-22T00:00:00.000Z",
    dueDate: "2026-12-22T00:00:00.000Z",
    ...overrides,
  };
}

function assertFaceSafeMessage(message: string) {
  const lowered = message.toLowerCase();
  for (const banned of ["vượt", "cảnh báo", "quá tay", "lỗi"]) {
    expect(lowered).not.toContain(banned);
  }
  expect(lowered).toMatch(/bạn|mình/);
}

describe("computeSafeToSpend pure engine", () => {
  it("matches report 6.1 exact fixture and formats calm Vietnamese summary", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const baseInput = {
      now: new Date("2026-12-15T03:00:00.000Z"), // 2026-12-15 10:00 Asia/Ho_Chi_Minh
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: {
        paydayDayOfMonth: 25,
        essentialsPerDay: 100_000,
        minimumBuffer: 2_000_000,
      },
      accounts: [
        { type: "bank", balance: 9_000_000, currency: "VND", balanceAsOf: anchor },
        { type: "credit", balance: 1_000_000, currency: "VND", balanceAsOf: anchor },
      ],
      transactionsSinceAnchor: [
        {
          kind: "saving",
          amount: 1_000_000,
          currency: "VND",
          occurredAt: "2026-12-14T12:00:00.000Z",
        },
      ],
      subscriptions: [makeSubscription()],
      installments: [makeInstallment()],
    };

    const result = computeSafeToSpend(baseInput);
    expect(result.status).toBe("ok");
    expect(result.today).toBe("2026-12-15");
    expect(result.nextPayday).toBe("2026-12-25");
    expect(result.daysUntilPayday).toBe(10);
    expect(result.available).toEqual({
      accountsTotal: 8_000_000,
      sinceUpdateNet: -1_000_000,
      total: 7_000_000,
      anchor,
    });
    expect(result.commitments.total).toBe(3_000_000);
    expect(result.essentials).toEqual({ perDay: 100_000, total: 1_000_000 });
    expect(result.minimumBuffer).toBe(2_000_000);
    expect(result.safeToSpend).toBe(1_000_000);
    expect(result.perDay).toBe(100_000);

    const msg = formatSafeToSpendMessage(result);
    expect(msg).toContain("1.000.000");
    expect(msg).toContain("100.000");
    expect(msg).toContain("/ngày");
    expect(msg).toContain("25/12");
    assertFaceSafeMessage(msg);

    // Credit/debt entered with a negative sign gives the exact same result
    const negativeCredit = computeSafeToSpend({
      ...baseInput,
      accounts: [
        { type: "bank", balance: 9_000_000, currency: "VND", balanceAsOf: anchor },
        { type: "credit", balance: -1_000_000, currency: "VND", balanceAsOf: anchor },
      ],
    });
    expect(negativeCredit.safeToSpend).toBe(1_000_000);
    expect(negativeCredit.available.accountsTotal).toBe(8_000_000);

    // Optional purchaseAmount preview
    const withPurchase = computeSafeToSpend({ ...baseInput, purchaseAmount: 400_000 });
    expect(withPurchase.purchaseAmount).toBe(400_000);
    expect(withPurchase.afterPurchase).toBe(600_000);
    assertFaceSafeMessage(formatSafeToSpendMessage(withPurchase));
  });

  it("releases commitment hold without double counting when paying a BNPL period", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const beforePay = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: {
        paydayDayOfMonth: 25,
        essentialsPerDay: 100_000,
        minimumBuffer: 2_000_000,
      },
      accounts: [
        { type: "bank", balance: 9_000_000, currency: "VND", balanceAsOf: anchor },
        { type: "credit", balance: 1_000_000, currency: "VND", balanceAsOf: anchor },
      ],
      transactionsSinceAnchor: [
        {
          kind: "saving",
          amount: 1_000_000,
          currency: "VND",
          occurredAt: "2026-12-14T12:00:00.000Z",
        },
      ],
      subscriptions: [makeSubscription()],
      installments: [makeInstallment()],
    });

    const afterPay = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: {
        paydayDayOfMonth: 25,
        essentialsPerDay: 100_000,
        minimumBuffer: 2_000_000,
      },
      accounts: [
        { type: "bank", balance: 9_000_000, currency: "VND", balanceAsOf: anchor },
        { type: "credit", balance: 1_000_000, currency: "VND", balanceAsOf: anchor },
      ],
      transactionsSinceAnchor: [
        {
          kind: "saving",
          amount: 1_000_000,
          currency: "VND",
          occurredAt: "2026-12-14T12:00:00.000Z",
        },
        {
          kind: "expense",
          amount: 2_000_000,
          currency: "VND",
          occurredAt: "2026-12-14T15:00:00.000Z",
        },
      ],
      subscriptions: [makeSubscription()],
      installments: [
        makeInstallment({
          paidCount: 1,
          remainingCount: 2,
          remainingAmount: 4_000_000,
          dueDate: "2027-01-22T00:00:00.000Z",
        }),
      ],
    });

    expect(beforePay.safeToSpend).toBe(1_000_000);
    expect(afterPay.safeToSpend).toBe(beforePay.safeToSpend);
    expect(beforePay.commitments.installments[0]?.dueBeforePayday).toBe(2_000_000);
    expect(afterPay.commitments.installments[0]?.dueBeforePayday).toBe(0);
  });

  it("keeps obligationTotal >= remainingAmount >= dueBeforePayday >= 0 including fees and overdue periods", () => {
    const bnplWithFee = makeInstallment({
      id: "bnpl-fee",
      title: "Kredivo Phone",
      provider: "Kredivo",
      total: 1_140_000,
      months: 3,
      paidCount: 0,
      remainingCount: 3,
      monthlyAmount: 400_000,
      remainingAmount: 1_200_000,
      fee: 60_000,
      obligationTotal: 1_200_000,
      startDate: "2026-11-20T00:00:00.000Z", // Nov 20 (overdue) and Dec 20 both < Dec 25 payday
      dueDate: "2026-11-20T00:00:00.000Z",
    });

    const partial = makeInstallment({
      id: "bnpl-partial",
      title: "Home PayLater",
      provider: "Home PayLater",
      total: 1_000_000,
      months: 3,
      paidCount: 1,
      remainingCount: 2,
      monthlyAmount: 333_333,
      remainingAmount: 666_666,
      fee: 0,
      obligationTotal: 1_000_000,
      startDate: "2026-11-20T00:00:00.000Z", // period 1 = Dec 20 < Dec 25, period 2 = Jan 20
      dueDate: "2026-12-20T00:00:00.000Z",
    });

    const result = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [
        {
          type: "cash",
          balance: 5_000_000,
          currency: "VND",
          balanceAsOf: "2026-12-14T00:00:00.000Z",
        },
      ],
      transactionsSinceAnchor: [],
      subscriptions: [],
      installments: [bnplWithFee, partial],
    });

    expect(result.commitments.installments).toHaveLength(2);
    const [first, second] = result.commitments.installments;
    expect(first?.periodsDue).toBe(2);
    expect(first?.dueBeforePayday).toBe(800_000);
    expect(first?.fee).toBe(60_000);
    expect(first?.obligationTotal).toBe(1_200_000);
    expect(second?.periodsDue).toBe(1);
    expect(second?.dueBeforePayday).toBe(333_333);

    for (const item of result.commitments.installments) {
      expect(item.obligationTotal).toBeGreaterThanOrEqual(item.remainingAmount);
      expect(item.remainingAmount).toBeGreaterThanOrEqual(item.dueBeforePayday);
      expect(item.dueBeforePayday).toBeGreaterThanOrEqual(0);
    }
  });

  it("enforces transfer invariance, strict > anchor rule, and savings account exclusion", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const base = {
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [
        { type: "bank", balance: 5_000_000, currency: "VND", balanceAsOf: anchor },
        {
          type: "savings",
          balance: 50_000_000,
          currency: "VND",
          balanceAsOf: "2026-12-15T00:00:00.000Z", // must NOT move anchor or enter accountsTotal
        },
      ],
      subscriptions: [],
      installments: [],
    };

    const baseline = computeSafeToSpend({
      ...base,
      transactionsSinceAnchor: [
        {
          kind: "expense",
          amount: 999_000,
          currency: "VND",
          occurredAt: "2026-12-14T09:59:59.000Z",
        },
        { kind: "income", amount: 999_000, currency: "VND", occurredAt: anchor }, // exact anchor <= anchor
      ],
    });
    expect(baseline.available).toEqual({
      accountsTotal: 5_000_000,
      sinceUpdateNet: 0,
      total: 5_000_000,
      anchor,
    });
    expect(baseline.safeToSpend).toBe(5_000_000);

    const withActivity = computeSafeToSpend({
      ...base,
      transactionsSinceAnchor: [
        {
          kind: "income",
          amount: 1_500_000,
          currency: "VND",
          occurredAt: "2026-12-14T10:00:01.000Z",
        },
        {
          kind: "expense",
          amount: 400_000,
          currency: "VND",
          occurredAt: "2026-12-14T11:00:00.000Z",
        },
        {
          kind: "saving",
          amount: 100_000,
          currency: "VND",
          occurredAt: "2026-12-14T12:00:00.000Z",
        },
        {
          kind: "transfer",
          amount: 3_000_000,
          currency: "VND",
          occurredAt: "2026-12-14T13:00:00.000Z",
        },
      ],
    });
    expect(withActivity.available.sinceUpdateNet).toBe(1_000_000);
    expect(withActivity.available.total).toBe(6_000_000);
    expect(withActivity.safeToSpend).toBe(6_000_000);
  });

  it("handles payday clamping, same-day payday rollover, year boundary, and daysUntilPayday >= 1", () => {
    const accounts = [
      {
        type: "bank",
        balance: 3_000_000,
        currency: "VND",
        balanceAsOf: "2026-01-01T00:00:00.000Z",
      },
    ];

    const febClamped = computeSafeToSpend({
      now: new Date("2027-02-10T05:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 31, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts,
      transactionsSinceAnchor: [],
      subscriptions: [],
      installments: [],
    });
    expect(febClamped.nextPayday).toBe("2027-02-28");
    expect(febClamped.daysUntilPayday).toBe(18);

    const sameDayRollover = computeSafeToSpend({
      now: new Date("2026-12-25T05:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts,
      transactionsSinceAnchor: [],
      subscriptions: [],
      installments: [],
    });
    expect(sameDayRollover.nextPayday).toBe("2027-01-25");
    expect(sameDayRollover.daysUntilPayday).toBe(31);

    const yearRollover = computeSafeToSpend({
      now: new Date("2026-12-31T05:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 1, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts,
      transactionsSinceAnchor: [],
      subscriptions: [],
      installments: [],
    });
    expect(yearRollover.nextPayday).toBe("2027-01-01");
    expect(yearRollover.daysUntilPayday).toBe(1);
    expect(yearRollover.daysUntilPayday).toBeGreaterThanOrEqual(1);
  });

  it("counts subscriptions strictly within [todayStart, paydayStart) including weekly repeats and one-time", () => {
    const result = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"), // todayStart = 2026-12-14T17:00Z, paydayStart = 2026-12-24T17:00Z
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [
        {
          type: "bank",
          balance: 5_000_000,
          currency: "VND",
          balanceAsOf: "2026-12-14T00:00:00.000Z",
        },
      ],
      transactionsSinceAnchor: [],
      subscriptions: [
        makeSubscription({
          id: "sub-past",
          title: "Past Due",
          amount: 100_000,
          recurringRule: "one-time",
          dueDate: "2026-12-14T16:59:59.000Z", // < todayStart
        }),
        makeSubscription({
          id: "sub-at-payday",
          title: "Exact Payday",
          amount: 200_000,
          recurringRule: "monthly",
          dueDate: "2026-12-24T17:00:00.000Z", // === paydayStart (excluded)
        }),
        makeSubscription({
          id: "sub-weekly-2",
          title: "Weekly Twice",
          amount: 150_000,
          recurringRule: "weekly",
          dueDate: "2026-12-16T00:00:00.000Z", // Dec 16 & Dec 23 -> 2
        }),
        makeSubscription({
          id: "sub-weekly-1",
          title: "Weekly Once",
          amount: 120_000,
          recurringRule: "weekly",
          dueDate: "2026-12-19T00:00:00.000Z", // Dec 19 only (Dec 26 >= payday) -> 1
        }),
        makeSubscription({
          id: "sub-onetime",
          title: "One-time",
          amount: 50_000,
          recurringRule: "one-time",
          dueDate: "2026-12-18T00:00:00.000Z",
        }),
        makeSubscription({
          id: "sub-undated",
          title: "Undated",
          amount: 999_000,
          recurringRule: "monthly",
          dueDate: null,
        }),
      ],
      installments: [],
    });

    expect(
      result.commitments.subscriptions.map((s) => [s.id, s.occurrences, s.dueBeforePayday]),
    ).toEqual([
      ["sub-weekly-2", 2, 300_000],
      ["sub-weekly-1", 1, 120_000],
      ["sub-onetime", 1, 50_000],
    ]);
    expect(result.commitments.total).toBe(470_000);
    expect(result.skipped.undatedSubscriptions).toBe(1);
  });

  it("skips and counts other-currency accounts, transactions, subscriptions, and installments", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const result = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [
        { type: "bank", balance: 4_000_000, currency: "VND", balanceAsOf: anchor },
        { type: "bank", balance: 1_000, currency: "USD", balanceAsOf: "2026-12-15T00:00:00.000Z" },
      ],
      transactionsSinceAnchor: [
        { kind: "expense", amount: 50, currency: "USD", occurredAt: "2026-12-14T12:00:00.000Z" },
      ],
      subscriptions: [makeSubscription({ id: "sub-usd", amount: 20, currency: "USD" })],
      installments: [makeInstallment({ id: "inst-usd", currency: "USD" })],
    });

    expect(result.available.total).toBe(4_000_000);
    expect(result.commitments.total).toBe(0);
    expect(result.safeToSpend).toBe(4_000_000);
    expect(result.skipped).toEqual({
      otherCurrencyAccounts: 1,
      otherCurrencyTransactions: 1,
      otherCurrencySubscriptions: 1,
      otherCurrencyInstallments: 1,
      undatedSubscriptions: 0,
    });
  });

  it("returns needs_setup when payday or accounts are missing, and clamps perDay >= 0 when short", () => {
    const missingBoth = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: null, essentialsPerDay: 100_000, minimumBuffer: 0 },
      accounts: [
        {
          type: "savings",
          balance: 10_000_000,
          currency: "VND",
          balanceAsOf: "2026-12-14T00:00:00.000Z",
        },
      ],
      transactionsSinceAnchor: [],
      subscriptions: [],
      installments: [],
      purchaseAmount: 200_000,
    });
    expect(missingBoth.status).toBe("needs_setup");
    expect(missingBoth.missing).toEqual(["payday", "accounts"]);
    expect(missingBoth.safeToSpend).toBeNull();
    expect(missingBoth.perDay).toBeNull();
    expect(missingBoth.afterPurchase).toBeNull();
    assertFaceSafeMessage(formatSafeToSpendMessage(missingBoth));

    const shortResult = computeSafeToSpend({
      now: new Date("2026-12-15T03:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 100_000, minimumBuffer: 2_000_000 },
      accounts: [
        {
          type: "bank",
          balance: 1_000_000,
          currency: "VND",
          balanceAsOf: "2026-12-14T00:00:00.000Z",
        },
      ],
      transactionsSinceAnchor: [],
      subscriptions: [makeSubscription()],
      installments: [],
      purchaseAmount: 300_000,
    });
    expect(shortResult.status).toBe("short");
    expect(shortResult.safeToSpend).toBe(-3_000_000);
    expect(shortResult.perDay).toBe(0);
    expect(shortResult.afterPurchase).toBe(-3_300_000);

    const okTightPurchase: SafeToSpendResult = {
      ...shortResult,
      status: "ok",
      safeToSpend: 200_000,
      perDay: 20_000,
      purchaseAmount: 500_000,
      afterPurchase: -300_000,
    };

    for (const sample of [
      missingBoth,
      { ...missingBoth, missing: ["payday"] as SafeToSpendResult["missing"] },
      { ...missingBoth, missing: ["accounts"] as SafeToSpendResult["missing"] },
      shortResult,
      { ...shortResult, purchaseAmount: null, afterPurchase: null },
      okTightPurchase,
    ]) {
      assertFaceSafeMessage(formatSafeToSpendMessage(sample));
    }
  });

  it("normalizes date-only billing dates to the civil day in negative-offset timezones while preserving explicit timestamps", () => {
    const result = computeSafeToSpend({
      now: new Date("2026-12-15T15:00:00.000Z"), // 2026-12-15 10:00 America/New_York
      timeZone: "America/New_York", // todayStart = 2026-12-15T05:00:00Z, paydayStart = 2026-12-25T05:00:00Z
      currency: "USD",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [
        {
          type: "bank",
          balance: 1_000,
          currency: "USD",
          balanceAsOf: "2026-12-14T15:00:00.000Z",
        },
      ],
      transactionsSinceAnchor: [],
      subscriptions: [
        makeSubscription({
          id: "sub-date-only-today",
          title: "Date-only Today",
          amount: 15,
          currency: "USD",
          recurringRule: "one-time",
          dueDate: "2026-12-15",
        }),
        makeSubscription({
          id: "sub-utc-noon-today",
          title: "UTC-noon Today",
          amount: 20,
          currency: "USD",
          recurringRule: "one-time",
          dueDate: "2026-12-15T12:00:00.000Z",
        }),
        makeSubscription({
          id: "sub-date-only-yesterday",
          title: "Date-only Yesterday",
          amount: 50,
          currency: "USD",
          recurringRule: "one-time",
          dueDate: "2026-12-14",
        }),
        makeSubscription({
          id: "sub-date-only-payday",
          title: "Date-only Payday",
          amount: 60,
          currency: "USD",
          recurringRule: "monthly",
          dueDate: "2026-12-25",
        }),
        makeSubscription({
          id: "sub-explicit-past-est",
          title: "Explicit Dec 14 23:59 EST",
          amount: 70,
          currency: "USD",
          recurringRule: "one-time",
          dueDate: "2026-12-15T04:59:59.000Z",
        }),
        makeSubscription({
          id: "sub-explicit-start-est",
          title: "Explicit Dec 15 00:00 EST",
          amount: 25,
          currency: "USD",
          recurringRule: "one-time",
          dueDate: "2026-12-15T05:00:00.000Z",
        }),
      ],
      installments: [
        makeInstallment({
          id: "inst-date-only-payday",
          title: "Starts on Payday",
          total: 300,
          months: 3,
          monthlyAmount: 100,
          remainingAmount: 300,
          obligationTotal: 300,
          currency: "USD",
          startDate: "2026-12-25",
          dueDate: "2026-12-25",
        }),
      ],
    });

    expect(
      result.commitments.subscriptions.map((s) => [s.id, s.occurrences, s.dueBeforePayday]),
    ).toEqual([
      ["sub-date-only-today", 1, 15],
      ["sub-utc-noon-today", 1, 20],
      ["sub-explicit-start-est", 1, 25],
    ]);
    expect(result.commitments.installments[0]?.periodsDue).toBe(0);
    expect(result.commitments.total).toBe(60);
    expect(result.safeToSpend).toBe(940);
  });

  it("counts post-anchor bill-split repayment of a pre-anchor bill as income without altering pre-anchor expenses", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const beforeRepayment = resolveBillSplitRepayment({
      billAmount: 1_200_000,
      repaidAmount: 900_000,
      billOccurredAt: "2026-12-13T19:00:00.000Z",
      repaymentOccurredAt: "2026-12-15T09:00:00.000Z",
      anchor,
    });
    expect(beforeRepayment).toEqual({
      mode: "income",
      repaidAmount: 900_000,
      nextExpenseAmount: null,
    });

    // Exact anchor boundary on the fronted bill is still pre-anchor (<= anchor)
    const exactAnchorBill = resolveBillSplitRepayment({
      billAmount: 1_200_000,
      repaidAmount: 900_000,
      billOccurredAt: anchor,
      repaymentOccurredAt: "2026-12-15T09:00:00.000Z",
      anchor,
    });
    expect(exactAnchorBill).toEqual({
      mode: "income",
      repaidAmount: 900_000,
      nextExpenseAmount: null,
    });

    const baseInput = {
      now: new Date("2026-12-15T10:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [{ type: "bank", balance: 8_800_000, currency: "VND", balanceAsOf: anchor }],
      subscriptions: [],
      installments: [],
    };

    const preRepaymentSts = computeSafeToSpend({
      ...baseInput,
      transactionsSinceAnchor: [
        // Pre-anchor fronted bill (already baked into the 8.8M balance at anchor)
        {
          kind: "expense",
          amount: 1_200_000,
          currency: "VND",
          occurredAt: "2026-12-13T19:00:00.000Z",
        },
      ],
    });
    expect(preRepaymentSts.available).toEqual({
      accountsTotal: 8_800_000,
      sinceUpdateNet: 0,
      total: 8_800_000,
      anchor,
    });
    expect(preRepaymentSts.safeToSpend).toBe(8_800_000);

    const postRepaymentSts = computeSafeToSpend({
      ...baseInput,
      transactionsSinceAnchor: [
        {
          kind: "expense",
          amount: 1_200_000,
          currency: "VND",
          occurredAt: "2026-12-13T19:00:00.000Z",
        },
        {
          kind: "income",
          amount: beforeRepayment.repaidAmount,
          currency: "VND",
          occurredAt: "2026-12-15T09:00:00.000Z",
        },
      ],
    });
    expect(postRepaymentSts.available).toEqual({
      accountsTotal: 8_800_000,
      sinceUpdateNet: 900_000,
      total: 9_700_000,
      anchor,
    });
    expect(postRepaymentSts.safeToSpend).toBe(9_700_000);
  });

  it("lowers the original expense without income when the fronted bill is dated after the anchor (or no post-anchor anchor applies)", () => {
    const anchor = "2026-12-14T10:00:00.000Z";
    const resolution = resolveBillSplitRepayment({
      billAmount: 1_200_000,
      repaidAmount: 900_000,
      billOccurredAt: "2026-12-14T19:00:00.000Z",
      repaymentOccurredAt: "2026-12-15T09:00:00.000Z",
      anchor,
    });
    expect(resolution).toEqual({
      mode: "lower_expense",
      repaidAmount: 900_000,
      nextExpenseAmount: 300_000,
    });

    // Missing anchor or pre-anchor repayment also keeps the lower_expense rule
    expect(
      resolveBillSplitRepayment({
        billAmount: 1_200_000,
        repaidAmount: 900_000,
        billOccurredAt: "2026-12-13T19:00:00.000Z",
        repaymentOccurredAt: "2026-12-14T09:00:00.000Z",
        anchor,
      }),
    ).toEqual({
      mode: "lower_expense",
      repaidAmount: 900_000,
      nextExpenseAmount: 300_000,
    });
    expect(
      resolveBillSplitRepayment({
        billAmount: 1_200_000,
        repaidAmount: 900_000,
        billOccurredAt: "2026-12-13T19:00:00.000Z",
        repaymentOccurredAt: "2026-12-15T09:00:00.000Z",
        anchor: null,
      }),
    ).toEqual({
      mode: "lower_expense",
      repaidAmount: 900_000,
      nextExpenseAmount: 300_000,
    });

    const baseInput = {
      now: new Date("2026-12-15T10:00:00.000Z"),
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      settings: { paydayDayOfMonth: 25, essentialsPerDay: 0, minimumBuffer: 0 },
      accounts: [{ type: "bank", balance: 10_000_000, currency: "VND", balanceAsOf: anchor }],
      subscriptions: [],
      installments: [],
    };

    const beforeRepay = computeSafeToSpend({
      ...baseInput,
      transactionsSinceAnchor: [
        {
          kind: "expense",
          amount: 1_200_000,
          currency: "VND",
          occurredAt: "2026-12-14T19:00:00.000Z",
        },
      ],
    });
    expect(beforeRepay.available.sinceUpdateNet).toBe(-1_200_000);
    expect(beforeRepay.available.total).toBe(8_800_000);

    const afterLoweredExpense = computeSafeToSpend({
      ...baseInput,
      transactionsSinceAnchor: [
        {
          kind: "expense",
          amount: resolution.nextExpenseAmount!,
          currency: "VND",
          occurredAt: "2026-12-14T19:00:00.000Z",
        },
      ],
    });
    expect(afterLoweredExpense.available.sinceUpdateNet).toBe(-300_000);
    expect(afterLoweredExpense.available.total).toBe(9_700_000);
    expect(afterLoweredExpense.safeToSpend).toBe(9_700_000);
  });
});
