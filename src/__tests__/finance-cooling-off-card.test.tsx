import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  FinanceCoolingOffCard,
  formatCoolingOffUntil,
} from "@/components/life-os/finance-cooling-off-card";
import type { FinanceQueryState } from "@/components/life-os/finance-commitment-shared";
import { useLifeOS } from "@/store/life-os";
import type { ItemDTO } from "@/types/life-os";

function renderCard(financeItems: ItemDTO[], status: FinanceQueryState = "ready") {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <FinanceCoolingOffCard
        financeItems={financeItems}
        displayCurrency="VND"
        status={status}
        onRetry={() => {}}
      />
    </QueryClientProvider>,
  );
}

const item = (id: string, status: string, metadata: ItemDTO["metadata"]) =>
  ({ id, type: "finance", status, title: `Món ${id}`, metadata }) as ItemDTO;

describe("FinanceCoolingOffCard", () => {
  it("formats the park-until time in the owner's timezone", () => {
    expect(formatCoolingOffUntil("2026-12-14T10:05:00.000Z", "Asia/Ho_Chi_Minh")).toBe(
      "17:05 14/12",
    );
  });

  it("renders nothing without an active cooling-off Item", () => {
    expect(
      renderCard([
        item("a", "active", { kind: "subscription", amount: 1 }),
        item("b", "done", { kind: "cooling_off", reason: "x" }),
      ]),
    ).toBe("");
  });

  it.each([
    ["loading", "Đang tải giỏ hạ nhiệt..."],
    ["error", "Không thể tải giỏ hạ nhiệt."],
  ] as const)("shows the cart while items are %s instead of hiding it", (status, label) => {
    const html = renderCard([], status);
    expect(html).toContain("Giỏ hạ nhiệt");
    expect(html).toContain(label);
  });

  it("lists active parked items with reason and park-until time, no minus sign", () => {
    useLifeOS.setState({ timezone: "Asia/Ho_Chi_Minh" });
    const html = renderCard([
      item("a", "active", {
        kind: "cooling_off",
        reason: "tai nghe cũ hơi rè",
        amount: 2_000_000,
        currency: "VND",
        coolingOffUntil: "2999-01-01T00:00:00.000Z",
      }),
    ]);
    expect(html).toContain("Giỏ hạ nhiệt");
    expect(html).toContain("Món a");
    expect(html).toContain("tai nghe cũ hơi rè");
    expect(html).toContain("Cất đến 07:00 01/01");
    expect(html).toContain("Vẫn mua");
    expect(html).not.toContain("−");
  });
});
