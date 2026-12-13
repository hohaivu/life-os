// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CleanSlatePreviewDTO } from "@/types/life-os";
import { CleanSlateCard } from "../clean-slate-card";

const useCleanSlateMock = vi.fn<() => { data?: CleanSlatePreviewDTO }>();
const applyMutateAsync = vi.fn().mockResolvedValue({
  applied: true,
  snoozedCount: 1,
  clearedDateCount: 1,
  expiredActionsCount: 1,
});
const undoMutateAsync = vi.fn().mockResolvedValue({
  undone: true,
  restoredItems: 2,
  restoredActions: 1,
});
const dismissMutateAsync = vi.fn().mockResolvedValue({
  dismissedAt: "2026-12-13T03:00:00.000Z",
});

vi.mock("@/lib/hooks", () => ({
  useCleanSlate: () => useCleanSlateMock(),
  useApplyCleanSlate: () => ({ mutateAsync: applyMutateAsync, isPending: false }),
  useUndoCleanSlate: () => ({ mutateAsync: undoMutateAsync, isPending: false }),
  useDismissCleanSlate: () => ({ mutateAsync: dismissMutateAsync, isPending: false }),
}));

vi.mock("@/lib/toast", () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("CleanSlateCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0));
    applyMutateAsync.mockClear();
    undoMutateAsync.mockClear();
    dismissMutateAsync.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders nothing when offer is false", () => {
    useCleanSlateMock.mockReturnValue({
      data: {
        offer: false,
        awayDays: 0,
        snooze: [],
        clearDate: [],
        expireActions: [],
        keep: [],
      },
    });

    const { container } = render(<CleanSlateCard />);
    expect(container.innerHTML).toBe("");
  });

  it("walks offer -> preview (listing keep group with obligation chips) -> apply -> done -> undo", async () => {
    useCleanSlateMock.mockReturnValue({
      data: {
        offer: true,
        awayDays: 4,
        snooze: [
          {
            id: "s1",
            title: "Tìm công thức nấu ăn tháng sau",
            dueDate: null,
            updatedAt: new Date(2026, 10, 25, 9, 0, 0).toISOString(),
          },
        ],
        clearDate: [
          {
            id: "c1",
            title: "Viết lại ghi chú chuyến đi",
            dueDate: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
            updatedAt: new Date(2026, 11, 10, 9, 0, 0).toISOString(),
          },
        ],
        expireActions: [
          {
            id: "a1",
            summary: "Gợi ý: đổi lịch tập gym",
            actionType: "reschedule",
            createdAt: new Date(2026, 11, 10, 9, 0, 0).toISOString(),
            expiresAt: null,
          },
        ],
        keep: [
          {
            id: "k1",
            title: "Gửi bản vẽ cho Minh",
            dueDate: new Date(2026, 11, 18, 9, 0, 0).toISOString(),
            hardDeadline: true,
            promisedTo: "Minh",
          },
        ],
      },
    });

    render(<CleanSlateCard />);

    // Offer state
    expect(screen.getByText("Chào bạn quay lại.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Để sau" })).toBeTruthy();

    // Open preview (still read-only, no apply call)
    fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
    expect(applyMutateAsync).not.toHaveBeenCalled();

    expect(screen.getByText("Xem trước dọn nhẹ")).toBeTruthy();
    expect(screen.getByText("Tìm công thức nấu ăn tháng sau")).toBeTruthy();
    expect(screen.getByText("Cập nhật lần cuối 25/11")).toBeTruthy();
    expect(screen.queryByText(/Không mở từ/)).toBeNull();
    expect(screen.getByText("Viết lại ghi chú chuyến đi")).toBeTruthy();
    expect(screen.getByText("Dự kiến 01/12 → bỏ ngày")).toBeTruthy();
    expect(screen.getByText("Gợi ý: đổi lịch tập gym")).toBeTruthy();

    // Keep group displays real obligation chips
    expect(screen.getByText("Giữ nguyên · không chạm tới")).toBeTruthy();
    expect(screen.getByText("Gửi bản vẽ cho Minh")).toBeTruthy();
    expect(screen.getByText("Hạn thật · 18/12")).toBeTruthy();
    expect(screen.getByText("Hứa với Minh")).toBeTruthy();

    // Apply calls backend with exact candidate ids
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng dọn nhẹ" }));

    await waitFor(() => {
      expect(applyMutateAsync).toHaveBeenCalledWith({
        snooze: ["s1"],
        clearDate: ["c1"],
        expireActions: ["a1"],
      });
    });

    expect(screen.getByText("Xong rồi. Việc của bạn vẫn an toàn.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hoàn tác" }));
    await waitFor(() => {
      expect(undoMutateAsync).toHaveBeenCalledTimes(1);
    });
  });

  it("calls dismiss when Để sau is clicked", async () => {
    useCleanSlateMock.mockReturnValue({
      data: {
        offer: true,
        awayDays: 4,
        snooze: [
          {
            id: "s1",
            title: "Soft task",
            dueDate: null,
            updatedAt: new Date(2026, 10, 25, 9, 0, 0).toISOString(),
          },
        ],
        clearDate: [],
        expireActions: [],
        keep: [],
      },
    });

    vi.useRealTimers();
    render(<CleanSlateCard />);
    fireEvent.click(screen.getByRole("button", { name: "Để sau" }));

    await waitFor(() => {
      expect(dismissMutateAsync).toHaveBeenCalledTimes(1);
    });
  });
});
