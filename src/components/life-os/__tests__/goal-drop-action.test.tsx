// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ItemDTO } from "@/types/life-os";
import { GoalDropAction } from "../goal-drop-action";

const mutate = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useUpdateItem: () => ({ mutate, isPending: false }),
}));

const { notify, toast } = vi.hoisted(() => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  toast: { error: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({ notify, toast }));

type MutateOpts = { onSuccess: () => void; onError: () => void };
const lastOpts = () => mutate.mock.lastCall![1] as MutateOpts;

const goal = (status: string) =>
  ({
    id: "g1",
    type: "goal",
    title: "Chạy marathon",
    status,
    commitment: "idea",
    completedAt: null,
  }) as ItemDTO;

describe("GoalDropAction", () => {
  beforeEach(() => vi.clearAllMocks());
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

  it("confirm archives and reports success only after the save succeeds", () => {
    render(<GoalDropAction item={goal("active")} />);
    fireEvent.click(screen.getByRole("button", { name: "Buông mục tiêu này" }));
    fireEvent.click(screen.getByRole("button", { name: "Buông nhẹ" }));
    expect(mutate).toHaveBeenCalledWith(
      { id: "g1", status: "archived", commitment: "idea", completedAt: null },
      expect.anything(),
    );
    expect(notify.success).not.toHaveBeenCalled();
    lastOpts().onSuccess();
    expect(notify.success).toHaveBeenCalledWith("Đã buông. Muốn quay lại lúc nào cũng được.");
  });

  it("a failed save says nothing changed and offers a retry", () => {
    render(<GoalDropAction item={goal("archived")} />);
    fireEvent.click(screen.getByRole("button", { name: "Theo đuổi lại" }));
    lastOpts().onError();
    expect(notify.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Chưa lưu được, mục tiêu vẫn như cũ.", {
      action: { label: "Thử lại", onClick: expect.any(Function) },
    });

    const retry = toast.error.mock.lastCall![1] as { action: { onClick: () => void } };
    retry.action.onClick();
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.lastCall![0]).toMatchObject({ id: "g1", status: "active" });
  });

  it("an archived goal can be taken back", () => {
    render(<GoalDropAction item={goal("archived")} />);
    expect(screen.queryByRole("button", { name: "Buông mục tiêu này" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Theo đuổi lại" }));
    expect(mutate).toHaveBeenCalledWith(
      { id: "g1", status: "active", commitment: "idea", completedAt: null },
      expect.anything(),
    );
  });
});
