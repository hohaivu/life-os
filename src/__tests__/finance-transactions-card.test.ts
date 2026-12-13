import { describe, expect, it } from "vite-plus/test";
import { parseTxAmountInput } from "@/components/life-os/finance-transactions-card";

describe("parseTxAmountInput", () => {
  it("accepts Vietnamese shorthand for VND and keeps plain numbers as typed", () => {
    expect(parseTxAmountInput("45k", "VND")).toBe(45000);
    expect(parseTxAmountInput("1tr2", "VND")).toBe(1_200_000);
    expect(parseTxAmountInput("45", "VND")).toBe(45);
    expect(parseTxAmountInput("12.5", "USD")).toBe(12.5);
    expect(parseTxAmountInput("45k", "USD")).toBeNaN();
  });
});
