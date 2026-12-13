// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { notify } from "@/lib/toast";
import { FOCUS_PRESETS, useLifeOS, type FocusMode } from "@/store/life-os";
import { FocusTimerRunner } from "../focus-timer-runner";

const recordMutate = vi.fn<(body: unknown) => Promise<{ sessions: number; minutes: number }>>();
const toggleMutate = vi.fn();

vi.mock("@/lib/hooks", () => ({
  qk: { focusToday: ["focus", "today"] },
  useFocusToday: () => ({}),
  useItems: () => ({ data: { items: [{ id: "habit-1", title: "Read" }] } }),
  useRecordFocusSession: () => ({ mutateAsync: recordMutate }),
  useToggleHabit: () => ({ mutate: toggleMutate }),
}));

vi.mock("@/lib/toast", () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const initialTimer = useLifeOS.getState().focusTimer;

function startAtLastSecond(
  mode: FocusMode,
  selected: { id: string; type: "task" | "habit" | "" } = { id: "", type: "" },
) {
  useLifeOS.setState({
    focusTimer: {
      ...initialTimer,
      mode,
      durationSeconds: FOCUS_PRESETS[mode].mins * 60,
      remainingSeconds: 1,
      running: true,
      selectedItemId: selected.id,
      selectedItemType: selected.type,
      soundEnabled: false,
      hydrated: true,
    },
  });
}

function renderRunner(sessionsToday?: number) {
  const qc = new QueryClient();
  if (sessionsToday !== undefined) {
    qc.setQueryData(["focus", "today"], { sessions: sessionsToday, minutes: sessionsToday * 25 });
  }
  render(
    <QueryClientProvider client={qc}>
      <FocusTimerRunner />
    </QueryClientProvider>,
  );
}

async function finishSession() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(800);
  });
}

describe("FocusTimerRunner", async () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    recordMutate.mockResolvedValue({ sessions: 1, minutes: 25 });
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useLifeOS.setState({ focusTimer: initialTimer });
  });

  it("records one session on focus completion and writes no day key to localStorage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    startAtLastSecond("focus", { id: "task-1", type: "task" });
    renderRunner(0);
    await finishSession();

    expect(recordMutate).toHaveBeenCalledTimes(1);
    expect(recordMutate).toHaveBeenCalledWith({ itemId: "task-1", durationMinutes: 25 });
    expect(setItem.mock.calls.some(([key]) => key.startsWith("lifeos-focus-2"))).toBe(false);
    expect(useLifeOS.getState().focusTimer.mode).toBe("short");
    setItem.mockRestore();
  });

  it("records nothing when a short break completes and switches back to focus", async () => {
    startAtLastSecond("short");
    renderRunner(0);
    await finishSession();

    expect(recordMutate).not.toHaveBeenCalled();
    expect(useLifeOS.getState().focusTimer.mode).toBe("focus");
  });

  it("starts a long break when the server counts this as the 4th session", async () => {
    // Another tab recorded a session, so this tab's cache (2) is stale.
    recordMutate.mockResolvedValue({ sessions: 4, minutes: 100 });
    startAtLastSecond("focus");
    renderRunner(2);
    await finishSession();

    expect(recordMutate).toHaveBeenCalledWith({ itemId: null, durationMinutes: 25 });
    expect(useLifeOS.getState().focusTimer.mode).toBe("long");
  });

  it("falls back to the cached count when saving fails", async () => {
    recordMutate.mockRejectedValue(new Error("offline"));
    startAtLastSecond("focus");
    renderRunner(3);
    await finishSession();

    expect(useLifeOS.getState().focusTimer.mode).toBe("long");
  });

  it("does not override a mode the owner picked while the save was in flight", async () => {
    let resolve!: (v: { sessions: number; minutes: number }) => void;
    recordMutate.mockReturnValue(new Promise((r) => (resolve = r)));
    startAtLastSecond("focus");
    renderRunner(0);
    await finishSession();
    act(() => useLifeOS.getState().switchFocusMode("custom", 10));
    await act(async () => resolve({ sessions: 4, minutes: 100 }));

    expect(useLifeOS.getState().focusTimer.mode).toBe("custom");
  });

  it("still logs a selected habit", async () => {
    startAtLastSecond("focus", { id: "habit-1", type: "habit" });
    renderRunner(0);
    await finishSession();

    expect(toggleMutate).toHaveBeenCalledWith({ id: "habit-1" });
    expect(notify.success).toHaveBeenCalledWith(
      "Focus complete! 25 min",
      "Read logged for today. Take a break!",
    );
  });

  it("names the unconfirmed session in the toast when saving fails and still starts the break", async () => {
    recordMutate.mockRejectedValue(new Error("Failed to fetch"));
    startAtLastSecond("focus");
    renderRunner(0);
    await finishSession();

    expect(notify.error).toHaveBeenCalledWith(
      "Focus session not confirmed",
      expect.stringContaining("check Today's totals on Focus"),
    );
    expect(useLifeOS.getState().focusTimer.mode).toBe("short");
  });
});
