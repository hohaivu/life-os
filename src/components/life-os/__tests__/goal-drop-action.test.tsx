// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ItemDTO } from "@/types/life-os";
import { GoalDropAction } from "../goal-drop-action";

const mutate = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useUpdateItem: () => ({ mutate, isPending: false }),
}));

vi.mock("@/lib/toast", () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const goal = (status: string) =>
  ({ id: "g1", type: "goal", title: "Chạy marathon", status }) as ItemDTO;

describe("GoalDropAction", () => {
  beforeEach(() => mutate.mockClear());
  afterEach(cleanup);

  it("cancel closes the dialog without a request", () => {
    render(<GoalDropAction item={goal("active")} />);
    fireEvent.click(screen.getByRole("button", { name: "Buông mục tiêu này" }));
    expect(screen.getByText("Không theo đuổi mục tiêu này nữa?")).toBeTruthy();
    expect(
      screen.getByText("Không sao cả. Không xoá gì, muốn quay lại lúc nào cũng được."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Để mình nghĩ thêm" }));
    expect(screen.queryByText("Không theo đuổi mục tiêu này nữa?")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("confirm archives only the status", () => {
    render(<GoalDropAction item={goal("active")} />);
    fireEvent.click(screen.getByRole("button", { name: "Buông mục tiêu này" }));
    fireEvent.click(screen.getByRole("button", { name: "Buông nhẹ" }));
    expect(mutate).toHaveBeenCalledWith({ id: "g1", status: "archived" });
  });

  it("an archived goal can be taken back", () => {
    render(<GoalDropAction item={goal("archived")} />);
    expect(screen.queryByRole("button", { name: "Buông mục tiêu này" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Theo đuổi lại" }));
    expect(mutate).toHaveBeenCalledWith({ id: "g1", status: "active" });
  });
});
