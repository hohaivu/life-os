// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BedtimeSetting } from "../bedtime-setting";

function renderSetting({ failFirstGet = false } = {}) {
  let failGet = failFirstGet;
  let serverPrefs: Record<string, unknown> = { timezone: "Asia/Ho_Chi_Minh", bedtime: null };
  const patchPayloads: Array<Record<string, unknown>> = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        patchPayloads.push(body);
        serverPrefs = { ...serverPrefs, ...body };
      } else if (failGet) {
        failGet = false;
        return new Response(JSON.stringify({ error: "down" }), { status: 500 });
      }
      return new Response(JSON.stringify(serverPrefs), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <BedtimeSetting />
    </QueryClientProvider>,
  );
  return { patchPayloads };
}

describe("BedtimeSetting", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is off by default and saves on, a new time, then off", async () => {
    const { patchPayloads } = renderSetting();

    const toggle = await screen.findByRole("switch", { name: "Giờ đi ngủ" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    const timeInput = screen.getByLabelText("Đi ngủ lúc") as HTMLInputElement;
    expect(timeInput.disabled).toBe(true);

    fireEvent.click(toggle);
    await waitFor(() => expect(patchPayloads).toEqual([{ bedtime: "23:00" }]));
    await waitFor(() => expect(timeInput.disabled).toBe(false));

    fireEvent.change(timeInput, { target: { value: "22:15" } });
    await waitFor(() => expect(patchPayloads.at(-1)).toEqual({ bedtime: "22:15" }));

    fireEvent.click(toggle);
    await waitFor(() => expect(patchPayloads.at(-1)).toEqual({ bedtime: null }));
  });

  it("explains a failed load and retries from the control", async () => {
    renderSetting({ failFirstGet: true });

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("Không tải được giờ đi ngủ."),
    );
    expect(screen.queryByLabelText("Đi ngủ lúc")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    const toggle = screen.getByRole("switch", { name: "Giờ đi ngủ" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Đi ngủ lúc")).toBeTruthy();
  });
});
