// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HabitMomentumBar, HabitRow } from "../habit-momentum";

const mutate = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useToggleHabit: () => ({ mutate, isPending: false }),
  useTodayKey: () => "2026-07-13",
}));

vi.mock("@/lib/toast", () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

// 2026-07-13 is a Monday
const TODAY = "2026-07-13";
const WEEK = ["normal", null, null, null, null, "normal", "minimum"] as const;

describe("habit momentum UI", () => {
  afterEach(() => {
    cleanup();
    mutate.mockClear();
  });

  it("labels each of the 7 cells with weekday and level, today last", () => {
    render(<HabitMomentumBar momentum={[...WEEK]} todayKey={TODAY} />);
    const cells = screen.getAllByRole("img");
    expect(cells).toHaveLength(7);
    expect(cells[0]!.getAttribute("aria-label")).toBe("Thứ Ba: bản đầy đủ");
    expect(cells[1]!.getAttribute("aria-label")).toBe("Thứ Tư: chưa ghi");
    expect(cells[6]!.getAttribute("aria-label")).toBe("Thứ Hai: bản tối thiểu");
  });

  it("hides the minimum button without minLabel and sends the matching level on click", () => {
    const { rerender } = render(
      <HabitRow
        habit={{ id: "hab-1", title: "Đọc sách", minLabel: null, momentum7d: [...WEEK] }}
        todayKey={TODAY}
        onOpen={() => {}}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Xong hôm nay: Đọc sách" }));
    expect(mutate).toHaveBeenLastCalledWith({ id: "hab-1", level: "normal" }, expect.anything());

    rerender(
      <HabitRow
        habit={{ id: "hab-1", title: "Đọc sách", minLabel: "1 trang", momentum7d: [...WEEK] }}
        todayKey={TODAY}
        onOpen={() => {}}
      />,
    );
    const minButton = screen.getByRole("button", { name: "Đã làm bản tối thiểu" });
    expect(minButton.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(minButton);
    expect(mutate).toHaveBeenLastCalledWith({ id: "hab-1", level: "minimum" }, expect.anything());
  });
});
