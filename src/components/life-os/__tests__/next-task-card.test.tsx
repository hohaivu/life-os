// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { NextTaskResponse } from "@/types/life-os";
import { useLifeOS } from "@/store/life-os";
import { NextTaskCard } from "../next-task-card";

const useNextTaskMock = vi.fn<
  () => {
    data?: NextTaskResponse;
    isLoading: boolean;
    isError?: boolean;
    isFetching?: boolean;
    refetch?: () => unknown;
  }
>();

vi.mock("@/lib/hooks", () => ({
  useNextTask: () => useNextTaskMock(),
}));

describe("NextTaskCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0));
    useLifeOS.setState({
      itemDetailId: null,
      aiDrawerOpen: false,
      aiDrawerPrefill: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useLifeOS.setState({
      itemDetailId: null,
      aiDrawerOpen: false,
      aiDrawerPrefill: null,
    });
  });

  it("renders one main + optional light task with obligation chips and opens AI drawer with unstickMe prefill", () => {
    useNextTaskMock.mockReturnValue({
      isLoading: false,
      data: {
        intensity: "normal",
        main: {
          id: "t-main",
          title: "Nộp hồ sơ thuế quý 4",
          dueDate: new Date(2026, 11, 20, 9, 0, 0).toISOString(),
          priority: 3,
          energy: 2,
          durationMinutes: 45,
          rescheduleCount: 0,
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Minh",
          domain: "work",
        },
        light: {
          id: "t-light",
          title: "Dọn 5 email cũ",
          dueDate: new Date(2026, 11, 15, 9, 0, 0).toISOString(),
          priority: 1,
          energy: 1,
          durationMinutes: 15,
          rescheduleCount: 0,
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          domain: "life",
        },
      },
    });

    const { container } = render(<NextTaskCard />);

    expect(screen.getByText("Hôm nay")).toBeTruthy();
    expect(screen.getByText("Việc chính")).toBeTruthy();
    expect(screen.getByText("Nộp hồ sơ thuế quý 4")).toBeTruthy();
    expect(screen.getByText("Hạn thật · 20/12")).toBeTruthy();
    expect(screen.getByText("Hứa với Minh")).toBeTruthy();
    expect(screen.getByText("Khoảng 45 phút")).toBeTruthy();

    expect(screen.getByText("Nếu hôm nay hơi đuối")).toBeTruthy();
    expect(screen.getByText("Dọn 5 email cũ")).toBeTruthy();
    expect(screen.getByText("Dự kiến 15/12")).toBeTruthy();
    expect(screen.getByText("15 phút · nhẹ")).toBeTruthy();

    expect(container.innerHTML).not.toMatch(/rose-|amber-|orange-|red-/);

    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu cùng AI" }));
    expect(useLifeOS.getState().aiDrawerOpen).toBe(true);
    expect(useLifeOS.getState().aiDrawerPrefill).toContain("unstickMe");
    expect(useLifeOS.getState().aiDrawerPrefill).toContain("Nộp hồ sơ thuế quý 4");

    fireEvent.click(screen.getByRole("button", { name: "Chọn việc này" }));
    expect(useLifeOS.getState().itemDetailId).toBe("t-light");
  });

  it("renders calm empty state without designer placeholder heading when main is null", () => {
    useNextTaskMock.mockReturnValue({
      isLoading: false,
      data: {
        intensity: "normal",
        main: null,
        light: null,
      },
    });

    render(<NextTaskCard />);

    expect(
      screen.getByText("Hôm nay chưa có việc cam kết. Thả một việc vào đây khi bạn sẵn sàng."),
    ).toBeTruthy();
    expect(screen.queryByText("Trạng thái trống")).toBeNull();
  });

  it("shows load error with retry action instead of empty state when fetch fails", () => {
    const refetch = vi.fn();
    useNextTaskMock.mockReturnValue({
      isLoading: false,
      isError: true,
      isFetching: false,
      data: undefined,
      refetch,
    });

    const { container } = render(<NextTaskCard />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Không tải được gợi ý việc hôm nay.")).toBeTruthy();
    expect(
      screen.queryByText("Hôm nay chưa có việc cam kết. Thả một việc vào đây khi bạn sẵn sàng."),
    ).toBeNull();
    expect(container.innerHTML).not.toMatch(/rose-|amber-|orange-|red-/);

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
