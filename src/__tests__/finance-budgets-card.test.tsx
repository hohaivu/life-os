import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { FinanceBudgetsCard } from "@/components/life-os/finance-budgets-card";
import { formatCurrency } from "@/lib/currency";
import type { FinanceBudgetItem } from "@/types/life-os";

function render(budget: FinanceBudgetItem) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <FinanceBudgetsCard
        budgets={[budget]}
        monthKey="2026-12"
        monthLabel="12/2026"
        displayCurrency="VND"
        status="ready"
        onRetry={() => {}}
      />
    </QueryClientProvider>,
  );
}

describe("FinanceBudgetsCard", () => {
  it("shows a fund with no positive availability as its signed balance, not 0% used", () => {
    const html = render({
      id: "f-flex",
      category: "Linh hoạt",
      envelopeType: "flexible",
      limitAmount: 100_000,
      carryoverAmount: -200_000,
      available: -100_000,
      spent: 50_000,
      remaining: -150_000,
      percent: 0,
    });
    expect(html).toContain(`Số dư: ${formatCurrency(-150_000, "VND")}`);
    expect(html).not.toContain("đã dùng");
  });

  it("keeps the usage bar for a fund with money available", () => {
    const html = render({
      id: "f-tet",
      category: "Tết",
      envelopeType: "seasonal",
      limitAmount: 1_000_000,
      carryoverAmount: 500_000,
      available: 1_500_000,
      spent: 300_000,
      remaining: 1_200_000,
      percent: 20,
    });
    expect(html).toContain("20% đã dùng");
    expect(html).not.toContain("Số dư");
  });
});
