// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useUpkeepSpan } from "@/lib/usage";

const fetchMock = vi.fn(async () => new Response("{}"));

function Surface({ active = true }: { active?: boolean }) {
  const onInteract = useUpkeepSpan("inbox", active);
  return (
    <button type="button" onPointerDownCapture={onInteract} onKeyDownCapture={onInteract}>
      tap
    </button>
  );
}

const tap = () => fireEvent.pointerDown(screen.getByRole("button"));
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const durations = () =>
  fetchMock.mock.calls.map(
    (call) =>
      (
        JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as {
          durationMs: number;
        }
      ).durationMs,
  );

describe("useUpkeepSpan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("records one tap as a 5 s span when the surface closes", () => {
    const { rerender } = render(<Surface />);
    tap();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<Surface active={false} />);
    expect(durations()).toEqual([5000]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/usage-events");
    expect(init).toMatchObject({ method: "POST", keepalive: true });
  });

  it("splits interactions over a 2 min+ gap into two spans", () => {
    const { unmount } = render(<Surface />);
    tap();
    advance(30_000);
    tap(); // span 1: 30 s
    advance(150_000);
    tap(); // gap > 2 min closes span 1
    expect(durations()).toEqual([35_000]);
    advance(10_000);
    tap();
    unmount();
    expect(durations()).toEqual([35_000, 15_000]);
  });

  it("caps a long span at 10 min", () => {
    const { unmount } = render(<Surface />);
    tap();
    for (let i = 0; i < 10; i++) {
      advance(60_000);
      tap();
    }
    unmount();
    expect(durations()).toEqual([600_000]);
  });

  it("flushes when the tab is hidden", () => {
    render(<Surface />);
    tap();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(durations()).toEqual([5000]);
  });

  it("sends nothing without an interaction", () => {
    const { unmount } = render(<Surface />);
    advance(60_000);
    unmount();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never throws when the request fails", () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const { unmount } = render(<Surface />);
    tap();
    expect(() => unmount()).not.toThrow();
  });
});
