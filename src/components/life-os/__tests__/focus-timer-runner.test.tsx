// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { notify } from "@/lib/toast";
import { FOCUS_PRESETS, useLifeOS, type FocusMode } from "@/store/life-os";
import { FocusTimerRunner } from "../focus-timer-runner";

const recordMutate = vi.fn();
const toggleMutate = vi.fn();

vi.mock("@/lib/hooks", () => ({
  qk: { focusToday: ["focus", "today"] },
  useFocusToday: () => ({}),
  useItems: () => ({ data: { items: [{ id: "habit-1", title: "Read" }] } }),
  useRecordFocusSession: () => ({ mutate: recordMutate }),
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

function finishSession() {
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  act(() => {
    vi.advanceTimersByTime(800);
  });
}

describe("FocusTimerRunner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useLifeOS.setState({ focusTimer: initialTimer });
  });

  it("records one session on focus completion and writes no day key to localStorage", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    startAtLastSecond("focus", { id: "task-1", type: "task" });
    renderRunner(0);
    finishSession();

    expect(recordMutate).toHaveBeenCalledTimes(1);
    expect(recordMutate).toHaveBeenCalledWith(
      { itemId: "task-1", durationMinutes: 25 },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
    expect(setItem.mock.calls.some(([key]) => key.startsWith("lifeos-focus-2"))).toBe(false);
    expect(useLifeOS.getState().focusTimer.mode).toBe("short");
    setItem.mockRestore();
  });

  it("records nothing when a short break completes and switches back to focus", () => {
    startAtLastSecond("short");
    renderRunner(0);
    finishSession();

    expect(recordMutate).not.toHaveBeenCalled();
    expect(useLifeOS.getState().focusTimer.mode).toBe("focus");
  });

  it("starts a long break when this is the 4th session of the day", () => {
    startAtLastSecond("focus");
    renderRunner(3);
    finishSession();

    expect(recordMutate).toHaveBeenCalledWith(
      { itemId: null, durationMinutes: 25 },
      expect.anything(),
    );
    expect(useLifeOS.getState().focusTimer.mode).toBe("long");
  });

  it("still logs a selected habit", () => {
    startAtLastSecond("focus", { id: "habit-1", type: "habit" });
    renderRunner(0);
    finishSession();

    expect(toggleMutate).toHaveBeenCalledWith({ id: "habit-1" });
    expect(notify.success).toHaveBeenCalledWith(
      "Focus complete! 25 min",
      "Read logged for today. Take a break!",
    );
  });

  it("shows an error toast when saving fails and still starts the break", () => {
    recordMutate.mockImplementation((_body, opts: { onError: (e: unknown) => void }) =>
      opts.onError(new Error("offline")),
    );
    startAtLastSecond("focus");
    renderRunner(0);
    finishSession();

    expect(notify.error).toHaveBeenCalledWith("offline");
    expect(useLifeOS.getState().focusTimer.mode).toBe("short");
  });
});
