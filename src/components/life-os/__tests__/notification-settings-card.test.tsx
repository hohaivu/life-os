// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs } from "@/lib/notification-policy";
import type { PreferencesDTO } from "@/types/life-os";
import { NotificationSettingsCard } from "../notification-settings-card";

function makePrefs(notifications?: Partial<NotificationPrefs>): PreferencesDTO {
  return {
    aiEnabled: true,
    aiSmartInbox: true,
    aiProvider: "z-ai-sdk",
    aiBaseUrl: "",
    aiModel: "",
    qrLoginEnabled: true,
    notificationsEnabled: false,
    notifications: {
      ...DEFAULT_NOTIFICATION_PREFS,
      ...notifications,
    },
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    paydayDayOfMonth: null,
    essentialsPerDay: 0,
    minimumBuffer: 0,
    hasApiKey: false,
    northStar: "",
  };
}

class MockNotification {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => "granted");
  static instances: Array<{ title: string; options?: NotificationOptions }> = [];

  constructor(title: string, options?: NotificationOptions) {
    MockNotification.instances.push({ title, options });
  }
}

function renderCard(initialPrefs: PreferencesDTO) {
  let serverPrefs = structuredClone(initialPrefs);
  const patchPayloads: Array<Record<string, unknown>> = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "/api/preferences" && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify(serverPrefs), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "/api/preferences" && init?.method === "PATCH") {
      const rawBody = typeof init.body === "string" ? init.body : "{}";
      const body = JSON.parse(rawBody) as {
        notifications?: Partial<NotificationPrefs>;
      };
      patchPayloads.push(body);
      serverPrefs = {
        ...serverPrefs,
        notifications: {
          ...serverPrefs.notifications,
          ...body.notifications,
        },
      };
      return new Response(JSON.stringify(serverPrefs), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });

  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <NotificationSettingsCard />
    </QueryClientProvider>,
  );

  return { ...view, patchPayloads, fetchMock };
}

describe("NotificationSettingsCard", () => {
  beforeEach(() => {
    MockNotification.permission = "default";
    MockNotification.instances = [];
    MockNotification.requestPermission.mockClear();
    vi.stubGlobal("Notification", MockNotification);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("locks group 1 with no switch and saves group 2 off in one tap", async () => {
    const { container, patchPayloads } = renderCard(makePrefs());

    const group1Text = await screen.findByText("Nhắc việc quan trọng");
    const group1Row = group1Text.closest("[data-state='locked']") as HTMLElement;
    expect(group1Row).toBeTruthy();
    expect(within(group1Row).getByText("Luôn bật, vì đây là việc có hậu quả thật.")).toBeTruthy();
    expect(within(group1Row).queryByRole("switch")).toBeNull();
    expect(within(group1Row).queryByRole("button")).toBeNull();

    const group2Switch = await screen.findByRole("switch", { name: "Mục tiêu bạn chọn" });
    await waitFor(() => {
      expect(group2Switch.hasAttribute("disabled")).toBe(false);
    });

    fireEvent.click(group2Switch);

    await waitFor(() => {
      expect(patchPayloads).toEqual([{ notifications: { voluntary: false } }]);
    });
    expect(container.textContent).not.toMatch(/overdue|days ago|quá hạn/i);
  });

  it("renders groups 2 and 4 as held when Quiet mode is on while keeping group 3 off", async () => {
    const { container } = renderCard(
      makePrefs({
        voluntary: true,
        suggestion: false,
        info: true,
        quietMode: true,
      }),
    );

    await screen.findByText("Đang bật: nhóm 2–4 được bỏ qua cho đến khi bạn tắt.");
    const quietModeText = screen.getByText("Chế độ yên tĩnh");
    const quietModeRow = quietModeText.closest("[data-state]") as HTMLElement;
    expect(quietModeRow.dataset.state).toBe("on");
    expect(
      within(quietModeRow).getByText("Đang bật: nhóm 2–4 được bỏ qua cho đến khi bạn tắt."),
    ).toBeTruthy();

    const voluntaryRow = screen
      .getByText("Mục tiêu bạn chọn")
      .closest("[data-state]") as HTMLElement;
    expect(voluntaryRow.dataset.state).toBe("held");
    expect(
      within(voluntaryRow).getByText(
        "Đang bỏ qua trong Chế độ yên tĩnh; thông báo mới sẽ tiếp tục khi bạn tắt.",
      ),
    ).toBeTruthy();

    const suggestionRow = screen
      .getByText("Gợi ý cải thiện")
      .closest("[data-state]") as HTMLElement;
    expect(suggestionRow.dataset.state).toBe("off");
    expect(within(suggestionRow).getByText("Check-in buổi tối kèm một gợi ý nhỏ.")).toBeTruthy();

    const infoRow = screen.getByText("Chỉ để biết").closest("[data-state]") as HTMLElement;
    expect(infoRow.dataset.state).toBe("held");
    expect(container.textContent).not.toMatch(/sẽ gửi lại/i);
  });

  it("toggles quiet hours off and back on and updates start/end times", async () => {
    const { patchPayloads } = renderCard(
      makePrefs({ quietHours: { start: "22:00", end: "07:00" } }),
    );

    const startInput = (await screen.findByLabelText("Bắt đầu")) as HTMLInputElement;
    const endInput = screen.getByLabelText("Kết thúc") as HTMLInputElement;
    await waitFor(() => {
      expect(startInput.disabled).toBe(false);
    });
    expect(startInput.value).toBe("22:00");
    expect(endInput.value).toBe("07:00");

    fireEvent.change(startInput, { target: { value: "21:30" } });
    await waitFor(() => {
      expect(patchPayloads).toContainEqual({
        notifications: { quietHours: { start: "21:30", end: "07:00" } },
      });
    });

    const quietHoursSwitch = screen.getByRole("switch", { name: "Giờ yên tĩnh" });
    fireEvent.click(quietHoursSwitch);
    await waitFor(() => {
      expect(patchPayloads).toContainEqual({
        notifications: { quietHours: null },
      });
      expect(screen.queryByLabelText("Bắt đầu")).toBeNull();
      expect(screen.queryByLabelText("Kết thúc")).toBeNull();
    });

    fireEvent.click(screen.getByRole("switch", { name: "Giờ yên tĩnh" }));
    await waitFor(() => {
      expect(patchPayloads).toContainEqual({
        notifications: { quietHours: { start: "21:30", end: "07:00" } },
      });
      expect((screen.getByLabelText("Bắt đầu") as HTMLInputElement).value).toBe("21:30");
    });
  });

  it("renders browser permission states and requests permission when Cho phép is clicked", async () => {
    MockNotification.permission = "default";
    MockNotification.requestPermission.mockImplementationOnce(async () => {
      MockNotification.permission = "granted";
      return "granted";
    });

    renderCard(makePrefs());
    const enableBtn = await screen.findByRole("button", { name: "Cho phép" });
    expect(screen.getByText("Chưa cho phép.")).toBeTruthy();

    fireEvent.click(enableBtn);
    await waitFor(() => {
      expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Đã cho phép.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Cho phép" })).toBeNull();
    });
    expect(MockNotification.instances).toHaveLength(1);

    cleanup();
    MockNotification.permission = "denied";
    renderCard(makePrefs());
    expect(await screen.findByText("Đã chặn — mở cài đặt trình duyệt để bật lại.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cho phép" })).toBeNull();
  });
});
