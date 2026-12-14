import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { getLocalDateStartInstant, getMonthBoundsInTimezone } from "@/lib/ai/timezone";
import { normalizeMonthlyEquivalent } from "@/lib/finance-commitments";
import { classifyFinanceItems, computeMonthlySummary, getMonthRange } from "@/lib/services/finance";

describe("monthly VND finance service", () => {
  it("normalizes recurring rules to monthly equivalents", () => {
    expect(normalizeMonthlyEquivalent(50_000, "daily")).toBe(1_500_000);
    expect(normalizeMonthlyEquivalent(100_000, "weekly")).toBe(433_000);
    expect(normalizeMonthlyEquivalent(200_000, "monthly")).toBe(200_000);
    expect(normalizeMonthlyEquivalent(2_400_000, "yearly")).toBe(200_000);
    expect(normalizeMonthlyEquivalent(500_000, "one-time")).toBe(0);
    expect(normalizeMonthlyEquivalent(500_000, null)).toBe(0);
  });

  it("computes timezone month bounds [start, end) with DST and year rollover", () => {
    const utcFeb = getMonthBoundsInTimezone("2025-02", "UTC");
    expect(utcFeb.start.toISOString()).toBe("2025-02-01T00:00:00.000Z");
    expect(utcFeb.end.toISOString()).toBe("2025-03-01T00:00:00.000Z");

    // America/New_York springs forward in March (EST -05:00 -> EDT -04:00)
    const nyMarch = getMonthBoundsInTimezone("2026-03", "America/New_York");
    const nyApril = getMonthBoundsInTimezone("2026-04", "America/New_York");
    expect(nyMarch.start.toISOString()).toBe("2026-03-01T05:00:00.000Z");
    expect(nyMarch.end.toISOString()).toBe("2026-04-01T04:00:00.000Z");
    expect(nyMarch.end.getTime()).toBe(nyApril.start.getTime());

    // Australia/Sydney transitions on Oct 1 (AEST +10:00 -> AEDT +11:00 at 02:00 local)
    const sydOct = getMonthBoundsInTimezone("2023-10", "Australia/Sydney");
    expect(sydOct.start.toISOString()).toBe("2023-09-30T14:00:00.000Z");
    expect(sydOct.end.toISOString()).toBe("2023-10-31T13:00:00.000Z");
  });

  it("computes DST-safe local civil date start instants via getLocalDateStartInstant", () => {
    expect(getLocalDateStartInstant(2026, 12, 15, "Asia/Ho_Chi_Minh").toISOString()).toBe(
      "2026-12-14T17:00:00.000Z",
    );
    expect(getLocalDateStartInstant(2026, 12, 25, "Asia/Ho_Chi_Minh").toISOString()).toBe(
      "2026-12-24T17:00:00.000Z",
    );

    // America/New_York springs forward on 2026-03-08 (EST -05:00 -> EDT -04:00 at 02:00 local)
    const nyDstDayStart = getLocalDateStartInstant(2026, 3, 8, "America/New_York");
    const nyNextDayStart = getLocalDateStartInstant(2026, 3, 9, "America/New_York");
    expect(nyDstDayStart.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(nyNextDayStart.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(nyNextDayStart.getTime() - nyDstDayStart.getTime()).toBe(23 * 3_600_000);

    // America/Havana repeats 00:00 on 2020-11-01 (CDT -04:00 -> CST -05:00 at 05:00Z)
    expect(getLocalDateStartInstant(2020, 11, 1, "America/Havana").toISOString()).toBe(
      "2020-11-01T04:00:00.000Z",
    );
  });

  it("computes month boundaries in the requested timezone and tiles across December rollover", () => {
    const decVn = getMonthRange("2026-12", "Asia/Ho_Chi_Minh");
    const janVn = getMonthRange("2027-01", "Asia/Ho_Chi_Minh");
    expect(decVn.month).toBe("2026-12");
    expect(decVn.start.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(decVn.end.toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(decVn.end.getTime()).toBe(janVn.start.getTime());

    const febUtc = getMonthRange("2025-02", "UTC");
    expect(febUtc.month).toBe("2025-02");
    expect(febUtc.start.toISOString()).toBe("2025-02-01T00:00:00.000Z");
    expect(febUtc.end.toISOString()).toBe("2025-03-01T00:00:00.000Z");
  });

  it("uses transition instant for skipped day-1 midnight and first occurrence for repeated day-1 midnight", () => {
    // America/Asuncion springs forward at 2017-10-01 00:00 -> 01:00 (-04:00 -> -03:00 at 04:00Z).
    // 2017-10-01T03:30:00.000Z is still 2017-09-30 23:30 locally and must belong to September.
    const asuncionSep = getMonthBoundsInTimezone("2017-09", "America/Asuncion");
    const asuncionOct = getMonthBoundsInTimezone("2017-10", "America/Asuncion");
    expect(asuncionSep.start.toISOString()).toBe("2017-09-01T04:00:00.000Z");
    expect(asuncionSep.end.toISOString()).toBe("2017-10-01T04:00:00.000Z");
    expect(asuncionOct.start.toISOString()).toBe("2017-10-01T04:00:00.000Z");
    expect(asuncionOct.end.toISOString()).toBe("2017-11-01T03:00:00.000Z");

    const splitTxs = [
      {
        id: "tx-sep-late",
        kind: "expense",
        amount: 100_000,
        category: "Food",
        occurredAt: new Date("2017-10-01T03:30:00.000Z"),
      },
      {
        id: "tx-oct-start",
        kind: "expense",
        amount: 250_000,
        category: "Food",
        occurredAt: new Date("2017-10-01T04:00:00.000Z"),
      },
    ];
    const sepSummary = computeMonthlySummary({
      month: "2017-09",
      timeZone: "America/Asuncion",
      transactions: splitTxs,
      budgets: [],
      financeItems: [],
      accounts: [],
    });
    const octSummary = computeMonthlySummary({
      month: "2017-10",
      timeZone: "America/Asuncion",
      transactions: splitTxs,
      budgets: [],
      financeItems: [],
      accounts: [],
    });
    expect(sepSummary.transactions.map((t) => t.id)).toEqual(["tx-sep-late"]);
    expect(sepSummary.totals.expense).toBe(100_000);
    expect(octSummary.transactions.map((t) => t.id)).toEqual(["tx-oct-start"]);
    expect(octSummary.totals.expense).toBe(250_000);

    // America/Havana falls back at 2020-11-01 01:00 -> 00:00 (-04:00 -> -05:00 at 05:00Z),
    // repeating local midnight; November must start at the first occurrence (04:00Z).
    const havanaOct = getMonthBoundsInTimezone("2020-10", "America/Havana");
    const havanaNov = getMonthBoundsInTimezone("2020-11", "America/Havana");
    expect(havanaOct.end.toISOString()).toBe("2020-11-01T04:00:00.000Z");
    expect(havanaNov.start.toISOString()).toBe("2020-11-01T04:00:00.000Z");
  });

  it("preserves low years (0000-0099) and rolls 9999-12 exclusive end cleanly into year 10000", () => {
    const year0Jan = getMonthRange("0000-01", "UTC");
    expect(year0Jan.start.toISOString()).toBe("0000-01-01T00:00:00.000Z");
    expect(year0Jan.end.toISOString()).toBe("0000-02-01T00:00:00.000Z");

    const year99Jan = getMonthRange("0099-01", "UTC");
    expect(year99Jan.start.toISOString()).toBe("0099-01-01T00:00:00.000Z");
    expect(year99Jan.end.toISOString()).toBe("0099-02-01T00:00:00.000Z");

    const year9999DecUtc = getMonthRange("9999-12", "UTC");
    expect(year9999DecUtc.start.toISOString()).toBe("9999-12-01T00:00:00.000Z");
    expect(year9999DecUtc.end.toISOString()).toBe("+010000-01-01T00:00:00.000Z");

    const year9999DecVn = getMonthRange("9999-12", "Asia/Ho_Chi_Minh");
    expect(year9999DecVn.start.toISOString()).toBe("9999-11-30T17:00:00.000Z");
    expect(year9999DecVn.end.toISOString()).toBe("9999-12-31T17:00:00.000Z");
  });

  it("resolves missing or invalid month in the given or effective timezone instead of UTC", () => {
    const prevUserTz = process.env.USER_TIMEZONE;
    vi.useFakeTimers();
    try {
      // 2026-11-30T17:30:00.000Z is 2026-12-01 00:30 in Asia/Ho_Chi_Minh, still 2026-11 in UTC
      vi.setSystemTime(new Date("2026-11-30T17:30:00.000Z"));
      delete process.env.USER_TIMEZONE;

      expect(getMonthRange(undefined, "Asia/Ho_Chi_Minh").month).toBe("2026-12");
      expect(getMonthRange("invalid", "Asia/Ho_Chi_Minh").month).toBe("2026-12");
      expect(getMonthRange(undefined, "UTC").month).toBe("2026-11");
      expect(getMonthRange().month).toBe("2026-12");
    } finally {
      vi.useRealTimers();
      if (prevUserTz === undefined) delete process.env.USER_TIMEZONE;
      else process.env.USER_TIMEZONE = prevUserTz;
    }
  });

  it("includes 00:00-06:59 local transactions on the 1st and excludes exact end instant", () => {
    const decSummary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      transactions: [
        {
          id: "tx-nov-last",
          kind: "expense",
          amount: 100_000,
          category: "Food",
          occurredAt: new Date("2026-11-30T16:59:59.999Z"),
        },
        {
          id: "tx-dec-start",
          kind: "expense",
          amount: 200_000,
          category: "Food",
          occurredAt: new Date("2026-11-30T17:00:00.000Z"),
        },
        {
          id: "tx-dec-early",
          kind: "expense",
          amount: 300_000,
          category: "Food",
          occurredAt: new Date("2026-11-30T17:30:00.000Z"),
        },
        {
          id: "tx-jan-exact-end",
          kind: "expense",
          amount: 400_000,
          category: "Food",
          occurredAt: new Date("2026-12-31T17:00:00.000Z"),
        },
      ],
      budgets: [],
      financeItems: [],
      accounts: [],
    });

    expect(decSummary.transactions.map((t) => t.id)).toEqual(["tx-dec-start", "tx-dec-early"]);
    expect(decSummary.totals.expense).toBe(500_000);

    const janSummary = computeMonthlySummary({
      month: "2027-01",
      timeZone: "Asia/Ho_Chi_Minh",
      currency: "VND",
      transactions: [
        {
          id: "tx-jan-exact-end",
          kind: "expense",
          amount: 400_000,
          category: "Food",
          occurredAt: new Date("2026-12-31T17:00:00.000Z"),
        },
      ],
      budgets: [],
      financeItems: [],
      accounts: [],
    });
    expect(janSummary.transactions.map((t) => t.id)).toEqual(["tx-jan-exact-end"]);
  });

  it("isolates transactions strictly to the requested month", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions: [
        {
          id: "tx-nov",
          kind: "expense",
          amount: 1_000_000,
          currency: "VND",
          category: "Food",
          note: "November dinner",
          occurredAt: new Date("2026-11-30T23:59:59.999Z"),
          recurringRule: "monthly",
        },
        {
          id: "tx-dec-1",
          kind: "income",
          amount: 25_000_000,
          currency: "VND",
          category: "Salary",
          note: "December Salary",
          occurredAt: new Date("2026-12-01T00:00:00.000Z"),
          recurringRule: "monthly",
        },
        {
          id: "tx-dec-2",
          kind: "expense",
          amount: 3_500_000,
          currency: "VND",
          category: "Food",
          note: "Groceries",
          occurredAt: new Date("2026-12-15T12:00:00.000Z"),
          recurringRule: "one-time",
        },
        {
          id: "tx-dec-3",
          kind: "saving",
          amount: 5_000_000,
          currency: "VND",
          category: "Emergency",
          note: "Monthly saving",
          occurredAt: new Date("2026-12-20T09:00:00.000Z"),
        },
        {
          id: "tx-jan",
          kind: "expense",
          amount: 2_000_000,
          currency: "VND",
          category: "Food",
          note: "January brunch",
          occurredAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      ],
      budgets: [],
      financeItems: [],
      accounts: [],
    });

    expect(summary.month).toBe("2026-12");
    expect(summary.transactions.map((t) => t.id)).toEqual(["tx-dec-1", "tx-dec-2", "tx-dec-3"]);
    expect(summary.totals).toEqual({
      income: 25_000_000,
      expense: 3_500_000,
      saving: 5_000_000,
      net: 21_500_000,
      fixedMonthly: 0,
    });
  });

  it("builds persistent subscriptions from active finance Items across every month and keeps recurring transactions in transactions only", () => {
    const transactions = [
      {
        id: "tx-recurring-nov",
        kind: "expense",
        amount: 150_000,
        currency: "VND",
        category: "Coffee",
        note: "Recurring coffee",
        occurredAt: "2026-12-06T00:00:00.000Z",
        recurringRule: "monthly",
      },
      {
        id: "tx-income",
        kind: "income",
        amount: 30_000_000,
        category: "Salary",
        note: "Monthly salary",
        occurredAt: "2026-12-05T00:00:00.000Z",
        recurringRule: "monthly",
      },
    ];
    const financeItems = [
      {
        id: "sub-netflix",
        type: "finance",
        title: "Netflix",
        status: "active",
        dueDate: new Date("2026-12-15T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 260_000,
          currency: "VND",
          recurring: "monthly",
          category: "Giải trí",
        }),
      },
      {
        id: "sub-legacy-spotify",
        type: "finance",
        title: "Spotify",
        status: "active",
        dueDate: new Date("2026-12-20T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "expense",
          amount: 1_200_000,
          recurring: "yearly",
          subscription: true,
        }),
      },
      {
        id: "sub-archived",
        type: "finance",
        title: "Old Gym",
        status: "archived",
        dueDate: new Date("2026-12-01T00:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 500_000,
          recurring: "monthly",
          category: "Sức khỏe",
        }),
      },
      {
        id: "sub-done",
        type: "finance",
        title: "Cancelled SaaS",
        status: "done",
        dueDate: null,
        metadata: JSON.stringify({
          kind: "subscription",
          amount: 300_000,
          recurring: "monthly",
        }),
      },
      {
        id: "one-time-legacy",
        type: "finance",
        title: "One-time purchase",
        status: "active",
        metadata: JSON.stringify({
          kind: "expense",
          amount: 400_000,
          recurring: "one-time",
          subscription: true,
        }),
      },
    ];

    const decSummary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions,
      budgets: [],
      financeItems,
      accounts: [],
    });
    const novSummary = computeMonthlySummary({
      month: "2026-11",
      timeZone: "UTC",
      currency: "VND",
      transactions,
      budgets: [],
      financeItems,
      accounts: [],
    });

    const expectedSubscriptions = [
      {
        id: "sub-netflix",
        title: "Netflix",
        category: "Giải trí",
        amount: 260_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 260_000,
        dueDate: "2026-12-15T00:00:00.000Z",
      },
      {
        id: "sub-legacy-spotify",
        title: "Spotify",
        category: "Hóa đơn",
        amount: 1_200_000,
        currency: "VND",
        recurringRule: "yearly",
        monthlyEquivalent: 100_000,
        dueDate: "2026-12-20T00:00:00.000Z",
      },
    ];

    expect(decSummary.subscriptions).toEqual(expectedSubscriptions);
    expect(novSummary.subscriptions).toEqual(expectedSubscriptions);
    expect(decSummary.transactions.map((t) => t.id)).toEqual(["tx-recurring-nov", "tx-income"]);
    expect(decSummary.totals.fixedMonthly).toBe(360_000);
  });

  it("includes active installments, excludes archived/done items, and computes totals.fixedMonthly", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions: [
        {
          id: "tx-exp",
          kind: "expense",
          amount: 1_000_000,
          category: "Food",
          occurredAt: "2026-12-03T10:00:00.000Z",
        },
      ],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "sub-icloud",
          type: "finance",
          title: "iCloud",
          status: "active",
          dueDate: new Date("2026-12-25T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "subscription",
            amount: 19_000,
            currency: "VND",
            recurring: "monthly",
            category: "Cloud",
          }),
        },
        {
          id: "inst-macbook",
          type: "finance",
          title: "MacBook Pro",
          status: "active",
          startDate: new Date("2026-09-10T00:00:00.000Z"),
          dueDate: new Date("2026-12-10T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "installment",
            total: 36_000_000,
            months: 12,
            amount: 3_000_000,
            currency: "VND",
            provider: "Techcombank",
            paidCount: 3,
          }),
        },
        {
          id: "inst-done",
          type: "finance",
          title: "Old Phone",
          status: "done",
          startDate: new Date("2026-01-01T00:00:00.000Z"),
          dueDate: null,
          metadata: JSON.stringify({
            kind: "installment",
            total: 12_000_000,
            months: 6,
            amount: 2_000_000,
            currency: "VND",
            paidCount: 6,
          }),
        },
        {
          id: "inst-archived",
          type: "finance",
          title: "Cancelled Bike",
          status: "archived",
          startDate: new Date("2026-06-01T00:00:00.000Z"),
          dueDate: new Date("2026-07-01T00:00:00.000Z"),
          metadata: JSON.stringify({
            kind: "installment",
            total: 10_000_000,
            months: 10,
            amount: 1_000_000,
            currency: "VND",
            paidCount: 1,
          }),
        },
      ],
    });

    expect(summary.installments).toEqual([
      {
        id: "inst-macbook",
        title: "MacBook Pro",
        provider: "Techcombank",
        total: 36_000_000,
        months: 12,
        paidCount: 3,
        remainingCount: 9,
        monthlyAmount: 3_000_000,
        remainingAmount: 27_000_000,
        fee: 0,
        obligationTotal: 36_000_000,
        currency: "VND",
        startDate: "2026-09-10T00:00:00.000Z",
        dueDate: "2026-12-10T00:00:00.000Z",
      },
    ]);
    expect(summary.totals).toEqual({
      income: 0,
      expense: 1_000_000,
      saving: 0,
      net: -1_000_000,
      fixedMonthly: 3_019_000,
    });
  });

  it("computes budget spent, remaining, and percent for the matching month", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions: [
        {
          id: "tx-1",
          kind: "expense",
          amount: 1_500_000,
          category: "Food",
          occurredAt: "2026-12-02T10:00:00.000Z",
        },
        {
          id: "tx-2",
          kind: "expense",
          amount: 250_000,
          category: "food",
          occurredAt: "2026-12-04T10:00:00.000Z",
        },
        {
          id: "tx-2b",
          kind: "expense",
          amount: 250_000,
          category: " FOOD ",
          occurredAt: "2026-12-05T10:00:00.000Z",
        },
        {
          id: "tx-3",
          kind: "expense",
          amount: 1_200_000,
          category: "Transport",
          occurredAt: "2026-12-10T10:00:00.000Z",
        },
        {
          id: "tx-income-food",
          kind: "income",
          amount: 500_000,
          category: "Food",
          occurredAt: "2026-12-11T10:00:00.000Z",
        },
      ],
      budgets: [
        { id: "b-1", month: "2026-12", category: "Food", limitAmount: 4_000_000 },
        { id: "b-2", month: "2026-12", category: "Transport", limitAmount: 1_000_000 },
        { id: "b-3", month: "2026-12", category: "ZeroCap", limitAmount: 0 },
        { id: "b-old", month: "2026-11", category: "Food", limitAmount: 3_000_000 },
      ],
      financeItems: [],
      accounts: [],
    });

    expect(summary.budgets).toEqual([
      {
        id: "b-1",
        category: "Food",
        envelopeType: "category",
        limitAmount: 4_000_000,
        carryoverAmount: 0,
        available: 4_000_000,
        spent: 2_000_000,
        remaining: 2_000_000,
        percent: 50,
      },
      {
        id: "b-2",
        category: "Transport",
        envelopeType: "category",
        limitAmount: 1_000_000,
        carryoverAmount: 0,
        available: 1_000_000,
        spent: 1_200_000,
        remaining: -200_000,
        percent: 120,
      },
      {
        id: "b-3",
        category: "ZeroCap",
        envelopeType: "category",
        limitAmount: 0,
        carryoverAmount: 0,
        available: 0,
        spent: 0,
        remaining: 0,
        percent: 0,
      },
    ]);
  });

  it("ignores a stale carryover on a category budget", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions: [],
      budgets: [
        {
          id: "b-food",
          month: "2026-12",
          category: "Food",
          limitAmount: 500_000,
          carryoverAmount: 700_000,
          envelopeType: "category",
        },
      ],
      financeItems: [],
      accounts: [],
    });
    expect(summary.budgets[0]).toMatchObject({
      carryoverAmount: 0,
      available: 500_000,
      remaining: 500_000,
    });
  });

  it("computes fund available = limit + carryover, remaining and percent against available", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      timeZone: "UTC",
      currency: "VND",
      transactions: [
        {
          id: "tx-tet",
          kind: "expense",
          amount: 300_000,
          category: "Tết",
          occurredAt: "2026-12-03T10:00:00.000Z",
        },
        {
          id: "tx-flex",
          kind: "expense",
          amount: 50_000,
          category: "Linh hoạt",
          occurredAt: "2026-12-04T10:00:00.000Z",
        },
      ],
      budgets: [
        {
          id: "f-tet",
          month: "2026-12",
          category: "Tết",
          limitAmount: 1_000_000,
          carryoverAmount: "500000.00",
          envelopeType: "seasonal",
        },
        {
          id: "f-flex",
          month: "2026-12",
          category: "Linh hoạt",
          limitAmount: 100_000,
          carryoverAmount: -200_000,
          envelopeType: "flexible",
        },
      ],
      financeItems: [],
      accounts: [],
    });

    expect(summary.budgets).toEqual([
      {
        id: "f-tet",
        category: "Tết",
        envelopeType: "seasonal",
        limitAmount: 1_000_000,
        carryoverAmount: 500_000,
        available: 1_500_000,
        spent: 300_000,
        remaining: 1_200_000,
        percent: 20,
      },
      {
        id: "f-flex",
        category: "Linh hoạt",
        envelopeType: "flexible",
        limitAmount: 100_000,
        carryoverAmount: -200_000,
        available: -100_000,
        spent: 50_000,
        remaining: -150_000,
        percent: 0,
      },
    ]);
  });

  it("parses savings goal items from finance items with metadata.kind === 'goal'", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [{ id: "acc-1", name: "VCB", type: "bank", balance: "12500000", currency: "VND" }],
      financeItems: [
        {
          id: "goal-1",
          type: "finance",
          title: "Emergency Fund",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 100_000_000, current: 35_000_000 }),
        },
        {
          id: "goal-2",
          type: "finance",
          title: "Laptop Fund",
          status: "active",
          metadata: { kind: "goal", amount: 2_000, current: 800, currency: "USD" },
        },
        {
          id: "non-goal",
          type: "finance",
          title: "Rent",
          status: "active",
          metadata: JSON.stringify({ kind: "expense", amount: 5_000_000 }),
        },
        {
          id: "archived-goal",
          type: "finance",
          title: "Old Goal",
          status: "archived",
          metadata: JSON.stringify({ kind: "goal", target: 10_000_000, current: 10_000_000 }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      {
        id: "goal-1",
        title: "Emergency Fund",
        target: 100_000_000,
        current: 35_000_000,
        currency: "VND",
      },
      {
        id: "goal-2",
        title: "Laptop Fund",
        target: 2_000,
        current: 800,
        currency: "USD",
      },
    ]);
    expect(summary.accounts[0]?.balance).toBe(12_500_000);
  });

  it("preserves base savings-goal currency strings verbatim while normalizing commitment currencies", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "goal-spaced",
          type: "finance",
          title: "Travel",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 1_000,
            current: 200,
            currency: " USD ",
          }),
        },
        {
          id: "goal-whitespace-only",
          type: "finance",
          title: "Buffer",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 500_000,
            current: 100_000,
            currency: "   ",
          }),
        },
        {
          id: "goal-empty",
          type: "finance",
          title: "Fallback",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 500_000, current: 0, currency: "" }),
        },
        {
          id: "sub-spaced",
          type: "finance",
          title: "Cloud",
          status: "active",
          metadata: JSON.stringify({
            kind: "subscription",
            amount: 10,
            recurring: "monthly",
            currency: " USD ",
          }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      { id: "goal-spaced", title: "Travel", target: 1_000, current: 200, currency: " USD " },
      {
        id: "goal-whitespace-only",
        title: "Buffer",
        target: 500_000,
        current: 100_000,
        currency: "   ",
      },
      { id: "goal-empty", title: "Fallback", target: 500_000, current: 0, currency: "VND" },
    ]);
    expect(summary.subscriptions[0]?.currency).toBe("USD");
  });

  it("keeps active savings goals with legacy subscription flags in savingsGoals as on main", () => {
    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      accounts: [],
      financeItems: [
        {
          id: "goal-legacy-sub",
          type: "finance",
          title: "Vacation",
          status: "active",
          metadata: JSON.stringify({
            kind: "goal",
            target: 300,
            current: 50,
            subscription: true,
            recurring: "monthly",
          }),
        },
        {
          id: "goal-regular",
          type: "finance",
          title: "Reserve",
          status: "active",
          metadata: JSON.stringify({ kind: "goal", target: 1_000, current: 200 }),
        },
        {
          id: "goal-archived-sub",
          type: "finance",
          title: "Old Vacation",
          status: "archived",
          metadata: JSON.stringify({
            kind: "goal",
            target: 500,
            current: 100,
            subscription: true,
            recurring: "monthly",
          }),
        },
      ],
    });

    expect(summary.savingsGoals).toEqual([
      { id: "goal-legacy-sub", title: "Vacation", target: 300, current: 50, currency: "VND" },
      { id: "goal-regular", title: "Reserve", target: 1_000, current: 200, currency: "VND" },
    ]);
    expect(summary.subscriptions.map((s) => s.id)).toEqual(["goal-legacy-sub"]);
  });

  it("parses and summarizes Postgres json_build_object backfilled subscription metadata", () => {
    const monthlyDueDate = new Date("2026-11-15T08:00:00.000Z");
    const yearlyDueDate = new Date("2026-10-05T00:00:00.000Z");

    const monthlyItem = {
      id: "legacysub_tx1",
      type: "finance",
      title: "iCloud+",
      status: "active",
      dueDate: monthlyDueDate,
      metadata:
        '{"kind" : "subscription", "amount" : 199000.00, "currency" : "VND", "recurring" : "monthly", "category" : "Hóa đơn", "legacyTransactionId" : "tx1"}',
    };
    const yearlyItem = {
      id: "legacysub_tx2",
      type: "finance",
      title: "Domain Renewal",
      status: "active",
      dueDate: yearlyDueDate,
      metadata:
        '{"kind" : "subscription", "amount" : 119.88, "currency" : "USD", "recurring" : "yearly", "category" : "Cloud", "legacyTransactionId" : "tx2"}',
    };

    const classified = classifyFinanceItems([monthlyItem], "VND");
    expect(classified.subscriptions).toEqual([
      {
        id: "legacysub_tx1",
        title: "iCloud+",
        category: "Hóa đơn",
        amount: 199_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 199_000,
        dueDate: "2026-11-15T08:00:00.000Z",
      },
    ]);
    expect(classified.installments).toEqual([]);
    expect(classified.savingsGoals).toEqual([]);

    const summary = computeMonthlySummary({
      month: "2026-12",
      currency: "VND",
      transactions: [],
      budgets: [],
      financeItems: [monthlyItem, yearlyItem],
      accounts: [],
    });

    expect(summary.subscriptions).toEqual([
      {
        id: "legacysub_tx1",
        title: "iCloud+",
        category: "Hóa đơn",
        amount: 199_000,
        currency: "VND",
        recurringRule: "monthly",
        monthlyEquivalent: 199_000,
        dueDate: "2026-11-15T08:00:00.000Z",
      },
      {
        id: "legacysub_tx2",
        title: "Domain Renewal",
        category: "Cloud",
        amount: 119.88,
        currency: "USD",
        recurringRule: "yearly",
        monthlyEquivalent: 9.99,
        dueDate: "2026-10-05T00:00:00.000Z",
      },
    ]);
    expect(summary.totals.fixedMonthly).toBe(199_009.99);
  });

  it("matches top-level subscription metadata defensively in the backfill migration and classifyFinanceItems", () => {
    const migrationSql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "prisma/migrations/20261212000000_backfill_legacy_recurring_subscriptions/migration.sql",
      ),
      "utf8",
    );

    expect(migrationSql).not.toMatch(/\bmetadata\b[^\n]*(~|!~|\bI?LIKE\b)/i);
    expect(migrationSql).toContain("::jsonb");
    expect(migrationSql).toContain("EXCEPTION WHEN data_exception");
    expect(migrationSql).toContain("jsonb_typeof(parsed) <> 'object'");
    expect(migrationSql).toContain("parsed -> 'kind'");
    expect(migrationSql).toContain("parsed -> 'subscription'");
    expect(migrationSql).toContain("parsed -> 'recurring'");
    expect(migrationSql).toContain("<> 'one-time'");
    expect(migrationSql).toContain('ON CONFLICT ("id") DO NOTHING');

    const nestedKindGoal = {
      id: "goal-nested-kind",
      type: "finance",
      title: "Cloud",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        target: 500,
        extra: { kind: "subscription" },
      }),
    };
    const nestedLegacyGoal = {
      id: "goal-nested-legacy",
      type: "finance",
      title: "Music",
      status: "active",
      metadata: JSON.stringify({
        kind: "goal",
        extra: { subscription: true, recurring: "monthly" },
      }),
    };
    const stringSubscriptionFlag = {
      id: "non-bool-sub",
      type: "finance",
      title: "Storage",
      status: "active",
      metadata: JSON.stringify({
        subscription: "true",
        recurring: "monthly",
      }),
    };
    const malformedJsonItem = {
      id: "malformed-meta",
      type: "finance",
      title: "Broken",
      status: "active",
      metadata: "{not-json",
    };
    const arrayJsonItem = {
      id: "array-meta",
      type: "finance",
      title: "Array",
      status: "active",
      metadata: "[1, 2]",
    };
    const actualSubscription = {
      id: "existing-sub",
      type: "finance",
      title: "Cloud",
      status: "active",
      metadata: JSON.stringify({
        kind: "subscription",
        amount: 79_000,
        recurring: "monthly",
      }),
    };
    const actualLegacySubscription = {
      id: "existing-legacy-sub",
      type: "finance",
      title: "VPN",
      status: "active",
      metadata: JSON.stringify({
        kind: "expense",
        subscription: true,
        recurring: "monthly",
        amount: 15.99,
      }),
    };

    const classified = classifyFinanceItems(
      [
        nestedKindGoal,
        nestedLegacyGoal,
        stringSubscriptionFlag,
        malformedJsonItem,
        arrayJsonItem,
        actualSubscription,
        actualLegacySubscription,
      ],
      "VND",
    );
    expect(classified.subscriptions.map((s) => s.id)).toEqual([
      "existing-sub",
      "existing-legacy-sub",
    ]);
  });
});
