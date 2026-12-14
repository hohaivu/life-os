// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PendingActionItem } from "@/types/life-os";
import { PendingActionsPanel } from "../pending-actions-panel";

const usePendingActionsMock =
  vi.fn<(status?: string) => { data?: { actions: PendingActionItem[] } }>();
const resolveMutateAsync = vi.fn().mockResolvedValue({ action: { id: "pa-1" } });

vi.mock("@/lib/hooks", async (importOriginal) => ({
  recordUsage: (await importOriginal<typeof import("@/lib/hooks")>()).recordUsage,
  usePendingActions: (status?: string) => usePendingActionsMock(status),
  useResolvePendingAction: () => ({ mutateAsync: resolveMutateAsync, isPending: false }),
}));

vi.mock("@/lib/toast", () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("PendingActionsPanel reschedule approval card", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0));
    usePendingActionsMock.mockClear();
    resolveMutateAsync.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("queries pending status only, renders real deadline + promised-to chips without rose/amber classes, and approves/rejects", async () => {
    usePendingActionsMock.mockReturnValue({
      data: {
        actions: [
          {
            id: "pa-1",
            source: "web",
            actionType: "reschedule",
            summary: "Dời giờ làm Gửi bản vẽ cho Minh",
            status: "pending",
            createdAt: "2026-12-13T02:00:00.000Z",
            payload: {
              updates: [
                {
                  itemId: "task-1",
                  title: "Gửi bản vẽ cho Minh",
                  scheduledAt: new Date(2026, 11, 14, 9, 0, 0).toISOString(),
                  currentDueDate: new Date(2026, 11, 18, 9, 0, 0).toISOString(),
                  hardDeadline: true,
                  promisedTo: "Minh",
                },
              ],
            },
          },
        ],
      },
    });

    const { container } = render(<PendingActionsPanel />);

    expect(usePendingActionsMock).toHaveBeenCalledWith("pending");
    expect(screen.getByText("Đề xuất dời việc · cần bạn duyệt")).toBeTruthy();
    expect(screen.getByText("Gửi bản vẽ cho Minh")).toBeTruthy();
    expect(screen.getByText("Hạn thật · 18/12")).toBeTruthy();
    expect(screen.getByText("Hứa với Minh")).toBeTruthy();
    expect(
      screen.getByText("Dời giờ làm sang 14/12, 09:00. Hạn thật 18/12 vẫn giữ nguyên."),
    ).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/rose-|amber-|orange-|red-/);

    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Duyệt dời" }));
    await waitFor(() => {
      expect(resolveMutateAsync).toHaveBeenCalledWith({ id: "pa-1", decision: "approve" });
    });

    fireEvent.click(screen.getByRole("button", { name: "Giữ nguyên" }));
    await waitFor(() => {
      expect(resolveMutateAsync).toHaveBeenCalledWith({ id: "pa-1", decision: "reject" });
    });
  });

  it("shows proposed date and start-end time range before the approval button for time-block reschedules", () => {
    usePendingActionsMock.mockReturnValue({
      data: {
        actions: [
          {
            id: "pa-block",
            source: "web",
            actionType: "reschedule",
            summary: "Dời khối giờ làm sang 14/12 14:00–15:00",
            status: "pending",
            createdAt: "2026-12-13T02:00:00.000Z",
            payload: {
              updates: [
                {
                  itemId: "task-2",
                  title: "Viết đặc tả API",
                  timeBlockStart: new Date(2026, 11, 14, 14, 0, 0).toISOString(),
                  timeBlockEnd: new Date(2026, 11, 14, 15, 0, 0).toISOString(),
                },
              ],
            },
          },
        ],
      },
    });

    render(<PendingActionsPanel />);

    const detail = screen.getByText("Dời giờ làm sang 14/12, 14:00–15:00.");
    const approveBtn = screen.getByRole("button", { name: "Duyệt dời" });
    expect(
      Boolean(detail.compareDocumentPosition(approveBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });
});
