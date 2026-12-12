import { addMonths } from "date-fns";
import { describe, expect, it } from "vite-plus/test";
import {
  defaultInstallmentAmount,
  installmentState,
  isInstallmentMeta,
  isSubscriptionMeta,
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
    expect(mid.nextDueDate?.toISOString()).toBe(addMonths(start, 4).toISOString());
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
    let meta: FinanceMetadata = {
      kind: "installment",
      total: 9_000_000,
      months,
      amount: 3_000_000,
      currency: "VND",
      provider: "Thẻ tín dụng",
      paidCount: 0,
      recurring: "monthly",
    };

    const originalSnapshot = { ...meta };

    for (let k = 1; k <= months; k++) {
      const payment = payInstallment(meta, startDate);
      expect(payment.metadata.paidCount).toBe(k);
      expect("recurring" in payment.metadata).toBe(false);

      if (k < months) {
        expect(payment.status).toBe("active");
        expect(payment.dueDate?.toISOString()).toBe(addMonths(startDate, k).toISOString());
      } else {
        expect(payment.status).toBe("done");
        expect(payment.dueDate).toBeNull();
      }
      meta = payment.metadata;
    }

    expect(originalSnapshot.paidCount).toBe(0);
    expect(() => payInstallment(meta, startDate)).toThrow("Installment already fully paid.");
  });
});
