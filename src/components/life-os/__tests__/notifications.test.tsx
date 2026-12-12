// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, render } from "@testing-library/react";
import type { DashboardStatsDTO } from "@/types/life-os";
import { NotificationManager } from "../notifications";

const useStatsMock = vi.fn<() => { data?: Partial<DashboardStatsDTO> }>();

vi.mock("@/lib/hooks", () => ({
  useStats: () => useStatsMock(),
}));

const notificationSpy = vi.fn<(title: string, options?: NotificationOptions) => void>();

class MockNotification {
  static permission: NotificationPermission = "granted";

  constructor(title: string, options?: NotificationOptions) {
    notificationSpy(title, options);
  }
}

describe("NotificationManager", () => {
  beforeEach(() => {
    notificationSpy.mockClear();
    sessionStorage.clear();
    MockNotification.permission = "granted";
    vi.stubGlobal("Notification", MockNotification);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("does not notify when only tasksOverdue is positive and tasksToday is 0", () => {
    useStatsMock.mockReturnValue({
      data: {
        tasksOverdue: 5,
        tasksToday: 0,
      },
    });

    render(<NotificationManager />);

    expect(notificationSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("lifeos-notified")).toBeNull();
  });

  it("notifies only for tasks due today once per session and never mentions overdue", () => {
    useStatsMock.mockReturnValue({
      data: {
        tasksOverdue: 3,
        tasksToday: 2,
      },
    });

    const { rerender } = render(<NotificationManager />);

    expect(notificationSpy).toHaveBeenCalledTimes(1);
    expect(notificationSpy).toHaveBeenCalledWith("📋 Tasks due today", {
      body: "You have 2 tasks due today.",
      icon: "/logo.svg",
      tag: "due-today",
    });
    expect(sessionStorage.getItem("lifeos-notified")).toBe("1");

    // Re-rendering with updated stats in the same session respects the once-per-session guard
    useStatsMock.mockReturnValue({
      data: {
        tasksOverdue: 4,
        tasksToday: 3,
      },
    });
    rerender(<NotificationManager />);

    expect(notificationSpy).toHaveBeenCalledTimes(1);
  });
});
