import { describe, expect, it } from "vite-plus/test";
import { formatCurrency, parseTxAmountInput, parseVietnameseAmount } from "@/lib/currency";
import { MAX_FINANCE_DECIMAL_AMOUNT } from "@/lib/finance-commitments";

const sure = (amount: number) => ({ confidence: "sure", amount });
const confirm = (amount: number | null) => ({ confidence: "confirm", amount });

const TABLE: [string, ReturnType<typeof sure | typeof confirm>][] = [
  ["1tr2", sure(1_200_000)],
  ["2tr", sure(2_000_000)],
  ["45k", sure(45_000)],
  ["150.000đ", sure(150_000)],
  ["2 củ", sure(2_000_000)],
  ["1,5tr", sure(1_500_000)],
  ["1.5 triệu", sure(1_500_000)],
  ["500 nghìn", sure(500_000)],
  ["1 tỷ", sure(1_000_000_000)],
  ["150000", sure(150_000)],
  ["1.200.000 VND", sure(1_200_000)],
  ["45K", sure(45_000)],
  ["  45k  ", sure(45_000)],
  ["2k5", sure(2_500)],
  ["1tr25", sure(1_250_000)],
  ["1tr05", sure(1_050_000)],
  ["12.5k", sure(12_500)],
  ["2 triệu đồng", sure(2_000_000)],
  ["500đ", sure(500)],
  ["45", confirm(45)],
  ["1tr2345", confirm(null)],
  ["1,500tr", confirm(null)],
  ["1,5", confirm(null)],
  ["3 lít", confirm(null)],
  ["abc", confirm(null)],
  ["", confirm(null)],
  ["0k", confirm(null)],
  ["-45k", confirm(null)],
  ["cf 45k", confirm(null)],
  ["1.000.000.000.000.000", confirm(null)],
];

describe("parseVietnameseAmount", () => {
  it.each(TABLE)("parses %j", (input, expected) => {
    expect(parseVietnameseAmount(input)).toEqual(expected);
  });

  it("is case-insensitive", () => {
    for (const [input] of TABLE) {
      expect(parseVietnameseAmount(input.toUpperCase())).toEqual(parseVietnameseAmount(input));
    }
  });

  it("round-trips formatCurrency VND output", () => {
    for (const n of [1000, 45_000, 1_200_000, 999_999_999, 123_456_789_012]) {
      expect(parseVietnameseAmount(formatCurrency(n, "VND"))).toEqual(sure(n));
    }
  });

  it("keeps sure amounts whole and in range, and never throws", () => {
    const extra = [
      "1tr250",
      "1 200 000",
      "1,200,000",
      "999999999999999k",
      "1e5",
      "NaN",
      " ",
      "2k05",
      "1.234,5",
    ];
    for (const input of [...TABLE.map(([s]) => s), ...extra]) {
      const result = parseVietnameseAmount(input);
      if (result.confidence === "sure") {
        expect(Number.isInteger(result.amount)).toBe(true);
        expect(result.amount).toBeGreaterThan(0);
        expect(result.amount).toBeLessThanOrEqual(MAX_FINANCE_DECIMAL_AMOUNT);
      } else if (result.amount !== null) {
        expect(Number.isInteger(result.amount)).toBe(true);
      }
    }
    expect(parseVietnameseAmount("1tr250")).toEqual(sure(1_250_000));
    expect(parseVietnameseAmount("1 200 000")).toEqual(sure(1_200_000));
    expect(parseVietnameseAmount("1.234,5")).toEqual(confirm(null));
  });
});

describe("parseTxAmountInput", () => {
  it("accepts Vietnamese shorthand for VND and keeps plain numbers as typed", () => {
    expect(parseTxAmountInput("45k", "VND")).toBe(45000);
    expect(parseTxAmountInput("1tr2", "VND")).toBe(1_200_000);
    expect(parseTxAmountInput("45", "VND")).toBe(45);
    expect(parseTxAmountInput("12.5", "USD")).toBe(12.5);
    expect(parseTxAmountInput("45k", "USD")).toBeNaN();
  });
});
