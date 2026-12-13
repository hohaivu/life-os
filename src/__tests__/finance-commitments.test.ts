import { describe, expect, it } from "vite-plus/test";
import {
  addUtcMonths,
  buildInstallmentFields,
  defaultInstallmentAmount,
  financeAmountInputConstraints,
  installmentState,
  isInstallmentMeta,
  isSubscriptionMeta,
  nextPrefilledInstallmentAmount,
  parseDateInputToIso,
  parseInstallmentForm,
  payInstallment,
} from "@/lib/finance-commitments";
import type { FinanceMetadata } from "@/types/life-os";

describe("finance commitments domain helpers", () => {
  it("identifies new and legacy subscription metadata while excluding one-time and non-subscriptions", () => {
    expect(
      isSubscriptionMeta({
        kind: "subscription",
        amount: 260_000,
        currency: "VND",
        recurring: "monthly",
        category: "Giải trí",
      }),
    ).toBe(true);

    expect(
      isSubscriptionMeta({
        kind: "expense",
        amount: 15.99,
        recurring: "monthly",
        subscription: true,
      }),
    ).toBe(true);

    expect(
      isSubscriptionMeta({
        kind: "expense",
        amount: 120_000,
        recurring: "one-time",
        subscription: true,
      }),
    ).toBe(false);

    expect(isSubscriptionMeta({ kind: "expense", amount: 500_000, subscription: true })).toBe(
      false,
    );
    expect(isSubscriptionMeta({ kind: "expense", amount: 500_000, recurring: "monthly" })).toBe(
      false,
    );
    expect(isSubscriptionMeta({ kind: "installment", total: 12_000_000, months: 12 })).toBe(false);
    expect(isSubscriptionMeta({ kind: "goal", target: 50_000_000, current: 0 })).toBe(false);
    expect(isSubscriptionMeta(null)).toBe(false);
  });

  it("identifies installment metadata strictly by kind === 'installment'", () => {
    expect(isInstallmentMeta({ kind: "installment", total: 12_000_000, months: 12 })).toBe(true);
    expect(isInstallmentMeta({ kind: "subscription", amount: 100_000 })).toBe(false);
    expect(isInstallmentMeta({ kind: "goal", target: 100_000 })).toBe(false);
    expect(isInstallmentMeta(undefined)).toBe(false);
  });

  it("rounds defaultInstallmentAmount to integer for VND and 2 decimals for other currencies", () => {
    expect(defaultInstallmentAmount(10_000_000, 12, "VND")).toBe(833_333);
    expect(defaultInstallmentAmount(12_000_000, 12, "VND")).toBe(1_000_000);
    expect(defaultInstallmentAmount(1_000, 3, "USD")).toBe(333.33);
    expect(defaultInstallmentAmount(2_000, 3, "USD")).toBe(666.67);
    expect(defaultInstallmentAmount(0, 12, "VND")).toBe(0);
    expect(defaultInstallmentAmount(1_000_000, 0, "VND")).toBe(0);
  });

  it("computes installmentState for fresh, mid-way, finished, and clamped paidCount inputs", () => {
    const start = new Date("2026-01-15T00:00:00.000Z");

    const fresh = installmentState(
      {
        kind: "installment",
        total: 12_000_000,
        months: 12,
        amount: 1_000_000,
        paidCount: 0,
        currency: "VND",
      },
      start,
    );
    expect(fresh).toEqual({
      total: 12_000_000,
      months: 12,
      paidCount: 0,
      remainingCount: 12,
      monthlyAmount: 1_000_000,
      remainingAmount: 12_000_000,
      fee: 0,
      obligationTotal: 12_000_000,
      nextDueDate: start,
      finished: false,
    });

    const mid = installmentState(
      {
        kind: "installment",
        total: 10_000_000,
        months: 10,
        paidCount: 4,
        currency: "VND",
      },
      start,
    );
    expect(mid.paidCount).toBe(4);
    expect(mid.remainingCount).toBe(6);
    expect(mid.monthlyAmount).toBe(1_000_000);
    expect(mid.remainingAmount).toBe(6_000_000);
    expect(mid.nextDueDate?.toISOString()).toBe("2026-05-15T00:00:00.000Z");
    expect(mid.finished).toBe(false);

    const finished = installmentState(
      { kind: "installment", total: 6_000_000, months: 6, amount: 1_000_000, paidCount: 6 },
      start,
    );
    expect(finished.remainingCount).toBe(0);
    expect(finished.remainingAmount).toBe(0);
    expect(finished.nextDueDate).toBeNull();
    expect(finished.finished).toBe(true);

    const negativePaid = installmentState(
      { kind: "installment", total: 6_000_000, months: 6, amount: 1_000_000, paidCount: -3 },
      start,
    );
    expect(negativePaid.paidCount).toBe(0);
    expect(negativePaid.remainingCount).toBe(6);

    const overPaid = installmentState(
      { kind: "installment", total: 6_000_000, months: 6, amount: 1_000_000, paidCount: 99 },
      start,
    );
    expect(overPaid.paidCount).toBe(6);
    expect(overPaid.remainingCount).toBe(0);
    expect(overPaid.nextDueDate).toBeNull();
    expect(overPaid.finished).toBe(true);
  });

  it("advances payInstallment step-by-step until done with null dueDate, omits recurring, and throws once finished", () => {
    const startDate = new Date("2026-03-10T00:00:00.000Z");
    const months = 3;
    const initialMeta: FinanceMetadata = {
      kind: "installment",
      total: 9_000_000,
      months,
      amount: 3_000_000,
      currency: "VND",
      provider: "Thẻ tín dụng",
      paidCount: 0,
      recurring: "monthly",
    };

    const initialSnapshot = structuredClone(initialMeta);
    const expectedDueDates = ["2026-04-10T00:00:00.000Z", "2026-05-10T00:00:00.000Z"];
    let currentMeta: FinanceMetadata = initialMeta;

    for (let k = 1; k <= months; k++) {
      const beforeStep = structuredClone(currentMeta);
      const payment = payInstallment(currentMeta, startDate);
      expect(currentMeta).toEqual(beforeStep);
      expect(payment.metadata.paidCount).toBe(k);
      expect("recurring" in payment.metadata).toBe(false);

      if (k < months) {
        expect(payment.status).toBe("active");
        expect(payment.dueDate?.toISOString()).toBe(expectedDueDates[k - 1]);
      } else {
        expect(payment.status).toBe("done");
        expect(payment.dueDate).toBeNull();
      }
      currentMeta = payment.metadata;
    }

    expect(initialMeta).toEqual(initialSnapshot);
    const finishedBeforeOverpay = structuredClone(currentMeta);
    expect(() => payInstallment(currentMeta, startDate)).toThrow("Installment already fully paid.");
    expect(currentMeta).toEqual(finishedBeforeOverpay);
  });

  it("uses explicit UTC calendar month arithmetic across month-end clamping, leap years, and offset timestamps", () => {
    const jan31 = new Date("2026-01-31T00:00:00.000Z");
    expect(addUtcMonths(jan31, 0).toISOString()).toBe("2026-01-31T00:00:00.000Z");
    expect(addUtcMonths(jan31, 1).toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(addUtcMonths(jan31, 2).toISOString()).toBe("2026-03-31T00:00:00.000Z");

    const leapJan31 = new Date("2024-01-31T12:00:00.000Z");
    expect(addUtcMonths(leapJan31, 1).toISOString()).toBe("2024-02-29T12:00:00.000Z");
    expect(addUtcMonths(leapJan31, 2).toISOString()).toBe("2024-03-31T12:00:00.000Z");

    const hcmStart = "2026-03-01T00:00:00+07:00";
    const paid = payInstallment(
      {
        kind: "installment",
        total: 6_000_000,
        months: 6,
        amount: 1_000_000,
        paidCount: 0,
      },
      hcmStart,
    );
    expect(paid.dueDate?.toISOString()).toBe("2026-03-28T17:00:00.000Z");
    expect(installmentState(paid.metadata, hcmStart).nextDueDate?.toISOString()).toBe(
      "2026-03-28T17:00:00.000Z",
    );
  });

  it("provides currency-accurate amount input constraints that permit standard VND and fractional USD values", () => {
    const passesNativeStep = (value: number, min: string, step: string) => {
      const scale = 100;
      const vInt = Math.round(value * scale);
      const minInt = Math.round(Number(min) * scale);
      const stepInt = Math.round(Number(step) * scale);
      return vInt >= minInt && (vInt - minInt) % stepInt === 0;
    };

    const vnd = financeAmountInputConstraints("VND");
    expect(vnd).toEqual({ min: "1", step: "1", inputMode: "numeric" });
    for (const validVnd of [1, 260_000, 833_333, 1_000_000, 12_000_000]) {
      expect(passesNativeStep(validVnd, vnd.min, vnd.step)).toBe(true);
    }
    expect(passesNativeStep(0, vnd.min, vnd.step)).toBe(false);
    expect(passesNativeStep(1.5, vnd.min, vnd.step)).toBe(false);

    const usd = financeAmountInputConstraints("USD");
    expect(usd).toEqual({ min: "0.01", step: "0.01", inputMode: "decimal" });
    for (const validUsd of [0.01, 0.5, 15.99, 333.33, 1000]) {
      expect(passesNativeStep(validUsd, usd.min, usd.step)).toBe(true);
    }
    expect(passesNativeStep(0, usd.min, usd.step)).toBe(false);
  });

  it("parses YYYY-MM-DD date inputs at UTC noon and rejects invalid or empty dates", () => {
    expect(parseDateInputToIso("2026-12-15")).toBe("2026-12-15T12:00:00.000Z");
    expect(parseDateInputToIso("2026-02-31")).toBeNull();
    expect(parseDateInputToIso("")).toBeNull();
    expect(parseDateInputToIso("   ")).toBeNull();
    expect(parseDateInputToIso(null)).toBeNull();
    expect(parseDateInputToIso("2026-06-01T08:30:00.000Z")).toBe("2026-06-01T08:30:00.000Z");
  });

  it("prefills monthly installment amount until user edits it, then preserves user override", () => {
    expect(
      nextPrefilledInstallmentAmount({
        total: 12_000_000,
        months: 12,
        currency: "VND",
        currentAmountInput: "",
        userEditedAmount: false,
      }),
    ).toBe("1000000");

    expect(
      nextPrefilledInstallmentAmount({
        total: 15_000_000,
        months: 10,
        currency: "VND",
        currentAmountInput: "1000000",
        userEditedAmount: false,
      }),
    ).toBe("1500000");

    expect(
      nextPrefilledInstallmentAmount({
        total: 15_000_000,
        months: 10,
        currency: "VND",
        currentAmountInput: "1600000",
        userEditedAmount: true,
      }),
    ).toBe("1600000");

    expect(
      nextPrefilledInstallmentAmount({
        total: 0,
        months: 12,
        currency: "VND",
        currentAmountInput: "",
        userEditedAmount: false,
      }),
    ).toBe("");

    expect(
      nextPrefilledInstallmentAmount({
        total: 12_000_000,
        months: 0,
        currency: "VND",
        currentAmountInput: "",
        userEditedAmount: false,
      }),
    ).toBe("");
  });

  it("validates and parses installment form drafts with default amount fallback and bounds", () => {
    expect(
      parseInstallmentForm(
        {
          title: "  MacBook Pro  ",
          provider: "  Thẻ tín dụng ",
          total: "12 000 000",
          months: "12",
          amount: "",
          startDate: "2026-12-12",
          paidCount: "",
        },
        "VND",
        true,
      ),
    ).toEqual({
      ok: true,
      value: {
        title: "MacBook Pro",
        provider: "Thẻ tín dụng",
        total: 12_000_000,
        months: 12,
        amount: 1_000_000,
        paidCount: 0,
        startDate: "2026-12-12T12:00:00.000Z",
      },
    });

    expect(
      parseInstallmentForm(
        {
          title: "Phone",
          provider: "",
          total: "1000",
          months: "10",
          amount: "110",
          startDate: "2026-12-12",
          paidCount: "11",
        },
        "USD",
        false,
      ).ok,
    ).toBe(false);

    expect(
      parseInstallmentForm(
        {
          title: "Phone",
          provider: "",
          total: "1000",
          months: "10",
          amount: "",
          startDate: "2026-12-12",
          paidCount: "0",
        },
        "USD",
        false,
      ).ok,
    ).toBe(false);

    expect(
      parseInstallmentForm(
        {
          title: "Phone",
          provider: "",
          total: "1000",
          months: "10",
          amount: "10.125",
          startDate: "2026-12-12",
          paidCount: "0",
        },
        "USD",
        false,
      ).ok,
    ).toBe(false);
  });

  it("builds installment fields with default amount, paidCount clamping, provider trimming/clearing, recurring stripping, and done status", () => {
    const startDate = new Date("2026-01-15T00:00:00.000Z");

    const fresh = buildInstallmentFields({
      total: 10_000_000,
      months: 12,
      currency: "VND",
      paidCount: -2,
      provider: "  Home Credit  ",
      startDate,
      existing: { recurring: "monthly", provider: "Old Bank" },
    });
    expect(fresh.status).toBe("active");
    expect(fresh.dueDate?.toISOString()).toBe(startDate.toISOString());
    expect(fresh.metadata).toEqual({
      kind: "installment",
      total: 10_000_000,
      months: 12,
      amount: 833_333,
      currency: "VND",
      paidCount: 0,
      provider: "Home Credit",
    });
    expect("recurring" in fresh.metadata).toBe(false);

    const clearedAndDone = buildInstallmentFields({
      total: 6_000_000,
      months: 6,
      amount: 1_000_000,
      paidCount: 99,
      provider: null,
      startDate,
      existing: fresh.metadata,
    });
    expect(clearedAndDone.status).toBe("done");
    expect(clearedAndDone.dueDate).toBeNull();
    expect(clearedAndDone.metadata.paidCount).toBe(6);
    expect("provider" in clearedAndDone.metadata).toBe(false);

    const clearedEmpty = buildInstallmentFields({
      total: 6_000_000,
      months: 6,
      amount: 1_000_000,
      paidCount: 2,
      provider: "   ",
      startDate,
      existing: fresh.metadata,
    });
    expect(clearedEmpty.status).toBe("active");
    expect(clearedEmpty.dueDate?.toISOString()).toBe("2026-03-15T00:00:00.000Z");
    expect("provider" in clearedEmpty.metadata).toBe(false);
  });

  it("computes BNPL fee and obligationTotal cleanly without inventing fees on default rounding", () => {
    const startDate = new Date("2026-12-01T00:00:00.000Z");

    const withFee = installmentState(
      {
        kind: "installment",
        total: 1_140_000,
        months: 3,
        amount: 400_000,
        paidCount: 0,
        currency: "VND",
      },
      startDate,
    );
    expect(withFee.fee).toBe(60_000);
    expect(withFee.obligationTotal).toBe(1_200_000);
    expect(withFee.remainingAmount).toBe(1_200_000);

    const noExplicitAmount = installmentState(
      {
        kind: "installment",
        total: 1_000_000,
        months: 3,
        paidCount: 0,
        currency: "VND",
      },
      startDate,
    );
    expect(noExplicitAmount.monthlyAmount).toBe(333_333);
    expect(noExplicitAmount.fee).toBe(0);
    expect(noExplicitAmount.obligationTotal).toBe(1_000_000);
    expect(noExplicitAmount.remainingAmount).toBe(999_999);

    const persistedDefaultRoundUp = buildInstallmentFields({
      total: 1_000_000,
      months: 6,
      currency: "VND",
      startDate,
    });
    const roundUpState = installmentState(persistedDefaultRoundUp.metadata, startDate);
    expect(roundUpState.monthlyAmount).toBe(166_667);
    expect(roundUpState.fee).toBe(0);
    expect(roundUpState.obligationTotal).toBe(1_000_000);
    expect(roundUpState.remainingAmount).toBeLessThanOrEqual(roundUpState.obligationTotal);

    const lowerExplicit = installmentState(
      {
        kind: "installment",
        total: 1_000_000,
        months: 3,
        amount: 300_000,
        paidCount: 0,
        currency: "VND",
      },
      startDate,
    );
    expect(lowerExplicit.fee).toBe(0);
    expect(lowerExplicit.obligationTotal).toBe(1_000_000);
  });
});
