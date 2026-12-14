// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CheckInDTO } from "@/types/life-os";
import { notify } from "@/lib/toast";
import { useLifeOS } from "@/store/life-os";
import { CheckInCard } from "../check-in-card";

const todayMock = vi.fn<() => { isPending: boolean; data?: { checkIn: CheckInDTO | null } }>();
const refetch = vi.fn();
const mutateAsync = vi.fn();

// No useCreateReview here: a Review write from the card would throw.
vi.mock("@/lib/hooks", async (importOriginal) => ({
  recordUsage: (await importOriginal<typeof import("@/lib/hooks")>()).recordUsage,
  useTodayCheckIn: () => ({ ...todayMock(), refetch }),
  useRecordCheckIn: () => ({ mutateAsync, isPending: false, variables: undefined }),
}));

vi.mock("@/lib/toast", () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe("CheckInCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    todayMock.mockReturnValue({ isPending: false, data: { checkIn: null } });
    mutateAsync.mockResolvedValue({ checkIn: null });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders nothing while today's check-in is loading", () => {
    todayMock.mockReturnValue({ isPending: true });
    const { container } = render(<CheckInCard />);
    expect(container.innerHTML).toBe("");
  });

  it("shows three energy chips and no Save button; one tap saves with valence null", async () => {
    render(<CheckInCard />);
    expect(screen.getAllByRole("button", { name: /^Energy / })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Energy Low" }));

    await waitFor(() => expect(notify.success).toHaveBeenCalledWith("Check-in saved"));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({ energy: 1, valence: null });
  });

  it("sends the selected mood with the energy tap", async () => {
    render(<CheckInCard />);
    fireEvent.click(screen.getByRole("button", { name: "Good mood" }));
    expect(screen.getByRole("button", { name: "Good mood" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Energy Strong" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ energy: 3, valence: 1 }));
  });

  it("tapping the selected mood again clears it", async () => {
    render(<CheckInCard />);
    const mood = screen.getByRole("button", { name: "Low mood" });
    fireEvent.click(mood);
    fireEvent.click(mood);
    expect(mood.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Energy Steady" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ energy: 2, valence: null }));
  });

  it("shows the checked-in state with no energy chips", () => {
    todayMock.mockReturnValue({
      isPending: false,
      data: {
        checkIn: { id: "ci-1", energy: 2, valence: null, createdAt: "2026-12-13T03:00:00.000Z" },
      },
    });
    render(<CheckInCard />);
    screen.getByText("Checked in today");
    screen.getByText("Energy Steady");
    expect(screen.queryByRole("button", { name: /^Energy / })).toBeNull();
  });

  it("shows an error toast and keeps the form when saving fails", async () => {
    mutateAsync.mockRejectedValue(new Error("boom"));
    render(<CheckInCard />);
    fireEvent.click(screen.getByRole("button", { name: "Energy Low" }));

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith("boom"));
    expect(screen.getAllByRole("button", { name: /^Energy / })).toHaveLength(3);
  });

  it("drops a mood picked on a previous local day when energy is tapped after midnight", async () => {
    useLifeOS.setState({ timezone: "UTC" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-13T23:59:00.000Z"));
    render(<CheckInCard />);
    fireEvent.click(screen.getByRole("button", { name: "Good mood" }));

    vi.setSystemTime(new Date("2026-12-14T00:01:00.000Z"));
    fireEvent.click(screen.getByRole("button", { name: "Energy Low" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ energy: 1, valence: null }));
  });

  it("shows a load error with Retry instead of the form when today's check-in fails to load", () => {
    todayMock.mockReturnValue({ isPending: false, data: undefined });
    render(<CheckInCard />);

    screen.getByText("Couldn't load today's check-in.");
    expect(screen.queryByRole("button", { name: /^Energy / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
