// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PreferencesDTO } from "@/types/life-os";

const prefs: Partial<PreferencesDTO> = {
  aiEnabled: true,
  aiSmartInbox: true,
  aiProvider: "openai-compatible",
  aiBaseUrl: "",
  aiModel: "",
  hasApiKey: false,
};

const { mockSavePrefs } = vi.hoisted(() => ({ mockSavePrefs: vi.fn() }));

vi.mock("@/lib/hooks", () => ({
  applyHydratedPreferences: vi.fn(),
  invalidateHabitDayQueries: vi.fn(),
  usePreferences: () => ({ data: prefs, isPending: false }),
  useUpdatePreferences: () => ({ mutateAsync: mockSavePrefs }),
  useSlackStatus: () => ({ data: undefined }),
  useGoogleCalendarStatus: () => ({ data: undefined }),
  useSyncGoogleCalendar: () => ({ mutate: vi.fn(), isPending: false }),
  useDisconnectGoogleCalendar: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/store/life-os", () => ({
  useLifeOS: () => ({ setView: vi.fn(), timezone: "UTC", setTimezone: vi.fn() }),
}));
vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));
vi.mock("../mcp-settings-card", () => ({ McpSettingsCard: () => null }));
vi.mock("../notification-settings-card", () => ({ NotificationSettingsCard: () => null }));
vi.mock("../memory-inspector-card", () => ({ MemoryInspectorCard: () => null }));

import { SettingsView } from "../views/settings-view";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SettingsView AI credentials", () => {
  it("links the API Key, Base URL and Model labels to their inputs", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { headers: { "Content-Type": "application/json" } })),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsView />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText(/^API Key/)).toHaveProperty("type", "password");
    expect(screen.getByLabelText("Base URL")).toHaveProperty(
      "placeholder",
      "https://api.openai.com/v1",
    );
    expect(screen.getByLabelText("Model")).toHaveProperty("placeholder", "Model ID");
  });

  it("saves the shown provider together with a new API key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { headers: { "Content-Type": "application/json" } })),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsView />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: "sk-new" } });
    fireEvent.click(screen.getByRole("button", { name: /Save AI Settings/ }));
    await waitFor(() =>
      expect(mockSavePrefs).toHaveBeenCalledWith(
        expect.objectContaining({ aiProvider: "openai-compatible", aiApiKey: "sk-new" }),
      ),
    );
  });
});
