// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/notification-policy";
import { useLifeOS } from "@/store/life-os";
import type { PreferencesDTO } from "@/types/life-os";
import { OnboardingFlow } from "../onboarding-flow";

const BROWSER_TZ = "Europe/Berlin";

function makePrefs(onboardedAt?: string): PreferencesDTO {
  return {
    aiEnabled: true,
    aiSmartInbox: true,
    aiProvider: "anthropic",
    aiBaseUrl: "",
    aiModel: "",
    qrLoginEnabled: true,
    notificationsEnabled: false,
    notifications: DEFAULT_NOTIFICATION_PREFS,
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    ...(onboardedAt ? { onboardedAt } : {}),
    paydayDayOfMonth: null,
    essentialsPerDay: 0,
    minimumBuffer: 0,
    hasApiKey: true,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function renderFlow(
  prefsResponse: () => Promise<Response>,
  routes: Record<string, () => Response> = {},
) {
  let prefs = makePrefs();
  const patches: Array<Record<string, unknown>> = [];
  const createdItems: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const override = routes[`${method} ${url}`];
      if (override) return override();
      if (url === "/api/preferences" && method === "GET") return prefsResponse();
      if (url === "/api/preferences" && method === "PATCH") {
        patches.push(body);
        prefs = { ...prefs, ...body };
        return json(prefs);
      }
      if (url === "/api/slack/test") {
        return json({
          ok: false,
          hasBotToken: true,
          hasSigningSecret: true,
          hasAllowedUser: false,
        });
      }
      if (url === "/api/ai/check") return json({ ok: true, provider: "anthropic", model: "m" });
      if (url === "/api/next-task") {
        return json({
          main: { id: "main-1", title: "Draft the outline" },
          light: { id: "light-1", title: "Reply to email" },
          intensity: "normal",
        });
      }
      if (url === "/api/items" && method === "POST") {
        createdItems.push(body);
        return json({ id: "new-1", ...body });
      }
      return new Response("Not Found", { status: 404 });
    }),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <OnboardingFlow />
    </QueryClientProvider>,
  );
  return { patches, createdItems };
}

const onboardedPatches = (patches: Array<Record<string, unknown>>) =>
  patches.filter((p) => "onboardedAt" in p);

async function goToTaskStep() {
  await screen.findByText("Confirm your timezone");
  fireEvent.click(screen.getByRole("button", { name: "Skip step" }));
  await screen.findByText(/Connected/);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Send a test to Slack");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Pick one 2-minute task");
}

describe("OnboardingFlow", () => {
  beforeEach(() => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: BROWSER_TZ,
    } as Intl.ResolvedDateTimeFormatOptions);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("stays hidden when onboardedAt is set", async () => {
    const fetchPrefs = vi.fn(async () => json(makePrefs("2026-01-01T00:00:00.000Z")));
    renderFlow(fetchPrefs);
    await waitFor(() => expect(fetchPrefs).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays hidden while prefs load and when they error", async () => {
    renderFlow(() => new Promise<Response>(() => {}));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    const fetchPrefs = vi.fn(async () => new Response("boom", { status: 500 }));
    renderFlow(fetchPrefs);
    await waitFor(() => expect(fetchPrefs).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows when onboardedAt is missing and Use saves the browser timezone", async () => {
    const { patches } = renderFlow(async () => json(makePrefs()));
    expect((await screen.findAllByText(BROWSER_TZ)).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() => expect(patches).toContainEqual({ timezone: BROWSER_TZ }));
    await waitFor(() => expect(useLifeOS.getState().timezone).toBe(BROWSER_TZ));
    expect(await screen.findByText("Check AI connection")).toBeTruthy();
  });

  it("does not preselect an invalid browser timezone", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: "Not/AZone!",
    } as Intl.ResolvedDateTimeFormatOptions);
    renderFlow(async () => json(makePrefs()));
    await screen.findByText("Confirm your timezone");
    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
    expect(screen.queryByText("Not/AZone!")).toBeNull();
  });

  it("lists the missing Slack items from the status after a failed test", async () => {
    renderFlow(async () => json(makePrefs()));
    await screen.findByText("Confirm your timezone");
    fireEvent.click(screen.getByRole("button", { name: "Skip step" }));
    await screen.findByText(/Connected/);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/default Slack destination/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Send test" }));

    expect(await screen.findByText("SLACK_ALLOWED_USER_ID")).toBeTruthy();
    expect(screen.queryByText("SLACK_BOT_TOKEN")).toBeNull();
    expect(screen.getByText(/server environment.*continue without Slack/)).toBeTruthy();
    expect(screen.queryByText(/Settings › Slack/)).toBeNull();
  });

  it.each([
    [
      "AI features are disabled in Settings.",
      /Turn on AI features in Settings.*continue without AI/,
      /Add a key/,
    ],
    [
      'Missing API key for provider "openai".',
      /Add a key in Settings › AI.*continue without AI/,
      /Turn on AI/,
    ],
  ])("picks the AI recovery copy from the failure reason: %s", async (reason, shown, hidden) => {
    renderFlow(async () => json(makePrefs()), {
      "POST /api/ai/check": () => json({ ok: false, reason }),
    });
    await screen.findByText("Confirm your timezone");
    fireEvent.click(screen.getByRole("button", { name: "Skip step" }));

    expect(await screen.findByText(shown)).toBeTruthy();
    expect(screen.queryByText(hidden)).toBeNull();
  });

  it("writes onboardedAt exactly once when closed", async () => {
    const { patches } = renderFlow(async () => json(makePrefs()));
    await screen.findByText("Confirm your timezone");

    fireEvent.click(screen.getByRole("button", { name: "Close onboarding" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onboardedPatches(patches)).toHaveLength(1);
    expect(Number.isNaN(Date.parse(String(onboardedPatches(patches)[0].onboardedAt)))).toBe(false);
  });

  it("starts a running 2-minute custom focus timer on the picked suggestion", async () => {
    const { patches } = renderFlow(async () => json(makePrefs()));
    await goToTaskStep();

    fireEvent.click(await screen.findByRole("button", { name: /Reply to email/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start 2-minute focus" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useLifeOS.getState().focusTimer).toMatchObject({
      mode: "custom",
      durationSeconds: 120,
      running: true,
      selectedItemId: "light-1",
      selectedItemType: "task",
    });
    expect(useLifeOS.getState().view).toBe("focus");
    expect(onboardedPatches(patches)).toHaveLength(1);
  });

  it("keeps the draft and shows an error when the typed task fails to save", async () => {
    useLifeOS.setState({ view: "dashboard" });
    useLifeOS.getState().setFocusTimer({ running: false, selectedItemId: null });
    const { patches } = renderFlow(async () => json(makePrefs()), {
      "POST /api/items": () => json({ error: "boom" }, 500),
    });
    await goToTaskStep();

    fireEvent.change(screen.getByLabelText("Type a 2-minute task"), {
      target: { value: "Water the plants" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start 2-minute focus" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/not saved/);
    expect(screen.getByLabelText<HTMLInputElement>("Type a 2-minute task").value).toBe(
      "Water the plants",
    );
    expect(useLifeOS.getState().focusTimer.running).toBe(false);
    expect(useLifeOS.getState().view).toBe("dashboard");
    expect(onboardedPatches(patches)).toHaveLength(0);
  });

  it("creates a 2-minute task from typed text and focuses it", async () => {
    const { createdItems } = renderFlow(async () => json(makePrefs()));
    await goToTaskStep();

    fireEvent.change(screen.getByLabelText("Type a 2-minute task"), {
      target: { value: "Water the plants" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start 2-minute focus" }));

    await waitFor(() => expect(useLifeOS.getState().focusTimer.selectedItemId).toBe("new-1"));
    expect(createdItems).toEqual([{ type: "task", title: "Water the plants", durationMinutes: 2 }]);
  });
});
