// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, render } from "@testing-library/react";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/notification-policy";
import type { DashboardStatsDTO, PreferencesDTO } from "@/types/life-os";
import { NotificationManager } from "../notifications";

const useStatsMock = vi.fn<() => { data?: Partial<DashboardStatsDTO> }>();
const usePreferencesMock = vi.fn<() => { data?: Partial<PreferencesDTO>; isPending: boolean }>();

vi.mock("@/lib/hooks", () => ({
  useStats: () => useStatsMock(),
  usePreferences: () => usePreferencesMock(),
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
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T05:00:00.000Z")); // 12:00 Asia/Ho_Chi_Minh (daytime)
    notificationSpy.mockClear();
    sessionStorage.clear();
    MockNotification.permission = "granted";
    vi.stubGlobal("Notification", MockNotification);
    usePreferencesMock.mockReturnValue({
      isPending: false,
      data: {
        timezone: "Asia/Ho_Chi_Minh",
        notifications: DEFAULT_NOTIFICATION_PREFS,
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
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

  it("does not notify when voluntary group is turned off", () => {
    useStatsMock.mockReturnValue({ data: { tasksToday: 2 } });
    usePreferencesMock.mockReturnValue({
      isPending: false,
      data: {
        timezone: "Asia/Ho_Chi_Minh",
        notifications: { ...DEFAULT_NOTIFICATION_PREFS, voluntary: false },
      },
    });

    render(<NotificationManager />);

    expect(notificationSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("lifeos-notified")).toBeNull();
  });

  it("does not notify when Quiet mode is on", () => {
    useStatsMock.mockReturnValue({ data: { tasksToday: 2 } });
    usePreferencesMock.mockReturnValue({
      isPending: false,
      data: {
        timezone: "Asia/Ho_Chi_Minh",
        notifications: { ...DEFAULT_NOTIFICATION_PREFS, quietMode: true },
      },
    });

    render(<NotificationManager />);

    expect(notificationSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("lifeos-notified")).toBeNull();
  });

  it("does not notify during quiet hours in the user timezone", () => {
    vi.setSystemTime(new Date("2026-12-13T16:30:00.000Z")); // 23:30 Asia/Ho_Chi_Minh
    useStatsMock.mockReturnValue({ data: { tasksToday: 2 } });

    render(<NotificationManager />);

    expect(notificationSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("lifeos-notified")).toBeNull();
  });

  it("waits while preferences are pending before deciding whether to notify", () => {
    useStatsMock.mockReturnValue({ data: { tasksToday: 2 } });
    usePreferencesMock.mockReturnValue({ isPending: true, data: undefined });

    const { rerender } = render(<NotificationManager />);
    expect(notificationSpy).not.toHaveBeenCalled();

    usePreferencesMock.mockReturnValue({
      isPending: false,
      data: {
        timezone: "Asia/Ho_Chi_Minh",
        notifications: { ...DEFAULT_NOTIFICATION_PREFS, voluntary: false },
      },
    });
    rerender(<NotificationManager />);
    expect(notificationSpy).not.toHaveBeenCalled();
  });
});
