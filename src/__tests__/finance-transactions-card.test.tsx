// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { FinanceTransactionDTO } from "@/types/life-os";

const { updateMutateAsync } = vi.hoisted(() => ({ updateMutateAsync: vi.fn() }));

vi.mock("@/lib/hooks", () => ({
  useDeleteFinanceTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateFinanceTransaction: () => ({ mutateAsync: updateMutateAsync, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import { FinanceTransactionsCard } from "@/components/life-os/finance-transactions-card";

// A stored note with padding: an untouched field must not be trimmed and re-sent.
const tx = {
  id: "tx-1",
  kind: "expense",
  amount: 45000,
  currency: "VND",
  category: "Ăn uống",
  note: " coffee ",
  occurredAt: "2026-12-01T00:00:00.000Z",
  recurringRule: null,
} as unknown as FinanceTransactionDTO;

function renderCard() {
  render(
    <FinanceTransactionsCard
      transactions={[tx]}
      status="ready"
      monthLabel="12/2026"
      displayCurrency="VND"
      onRetry={() => {}}
    />,
  );
}

describe("FinanceTransactionsCard inline edit", () => {
  beforeEach(() => {
    updateMutateAsync.mockReset().mockResolvedValue({});
  });
  afterEach(cleanup);

  it("PATCHes only the edited amount", async () => {
    renderCard();
    fireEvent.click(screen.getByLabelText("Edit transaction"));
    fireEvent.change(screen.getByLabelText("Số tiền"), { target: { value: "50k" } });
    await act(async () => {
      fireEvent.click(screen.getByText("Lưu"));
    });
    expect(updateMutateAsync).toHaveBeenCalledTimes(1);
    expect(updateMutateAsync.mock.calls[0]?.[0]).toEqual({ id: "tx-1", amount: 50000 });
  });

  it("Cancel sends nothing and returns focus to the row's edit button", () => {
    renderCard();
    fireEvent.click(screen.getByLabelText("Edit transaction"));
    // Focus enters the form on open.
    expect(document.activeElement).toBe(screen.getByLabelText("Loại giao dịch"));
    fireEvent.change(screen.getByLabelText("Ghi chú"), { target: { value: "tea" } });
    fireEvent.click(screen.getByText("Hủy"));
    expect(updateMutateAsync).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText("Edit transaction"));
  });
});
