// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReviewDTO } from "@/types/life-os";
import { ReviewsView } from "../views/reviews-view";

const createReview = vi.fn(async (_input: unknown) => ({}));
const updatePrefs = vi.fn();
const reviewsMock =
  vi.fn<(type?: string) => { data?: { reviews: ReviewDTO[] }; isLoading: boolean }>();
const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }));
const prefsMock = vi.fn<() => { data?: { northStar: string } }>();

vi.mock("@/lib/hooks", () => ({
  useReviews: (type?: string) => reviewsMock(type),
  useCreateReview: () => ({ mutateAsync: createReview, isPending: false }),
  useDeleteReview: () => ({ mutate: vi.fn() }),
  usePreferences: () => prefsMock(),
  useUpdatePreferences: () => ({ mutate: updatePrefs, isPending: false }),
  useInbox: () => {
    throw new Error("Reviews must not call useInbox");
  },
  useItems: () => {
    throw new Error("Reviews must not call useItems");
  },
}));

vi.mock("@/lib/toast", () => ({ notify: { success: vi.fn(), error: notifyError } }));

function review(overrides: Partial<ReviewDTO>): ReviewDTO {
  return {
    id: "r1",
    type: "daily",
    date: "2026-12-12T10:00:00.000Z",
    weekStart: null,
    weekEnd: null,
    status: "completed",
    wins: null,
    challenges: null,
    learnings: null,
    priorities: null,
    gratitude: null,
    mood: null,
    energy: null,
    notes: null,
    createdAt: "2026-12-12T10:00:00.000Z",
    updatedAt: "2026-12-12T10:00:00.000Z",
    ...overrides,
  } as ReviewDTO;
}

// Radix Tabs switch on mousedown, not click.
function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

describe("ReviewsView", () => {
  beforeEach(() => {
    reviewsMock.mockReturnValue({ data: { reviews: [] }, isLoading: false });
    prefsMock.mockReturnValue({ data: { northStar: "Evenings for family" } });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("weekly form has exactly 3 intention inputs, no checklist or sliders, and sends only non-blank intentions", async () => {
    render(<ReviewsView />);
    openTab("Weekly");
    fireEvent.click(screen.getByRole("button", { name: "New reflection" }));

    const inputs = screen.getAllByRole("textbox", { name: /^Intention/ });
    expect(inputs).toHaveLength(3);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText(/checklist/i)).toBeNull();
    expect(screen.queryByText(/in inbox|open task/i)).toBeNull();

    const save = screen.getByRole("button", { name: "Save" });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(inputs[0], { target: { value: "Ship reviews" } });
    fireEvent.change(inputs[2], { target: { value: "Two walks" } });
    fireEvent.click(save);

    await waitFor(() => expect(createReview).toHaveBeenCalledTimes(1));
    const payload = createReview.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      type: "weekly",
      status: "completed",
      priorities: ["Ship reviews", "Two walks"],
    });
    expect(payload).not.toHaveProperty("mood");
    expect(payload).not.toHaveProperty("energy");
  });

  it("daily form sends wins and notes", async () => {
    render(<ReviewsView />);
    fireEvent.click(screen.getByRole("button", { name: "New reflection" }));

    const save = screen.getByRole("button", { name: "Save" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What went well?"), { target: { value: "Cooked" } });
    fireEvent.change(screen.getByLabelText(/Anything else to note/), {
      target: { value: "Slept early" },
    });
    fireEvent.click(save);

    await waitFor(() => expect(createReview).toHaveBeenCalledTimes(1));
    const payload = createReview.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ type: "daily", wins: "Cooked", notes: "Slept early" });
    expect(payload).not.toHaveProperty("mood");
  });

  it("renders the North Star and saves an edit with { northStar }", () => {
    render(<ReviewsView />);
    expect(screen.getByText("Evenings for family")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("North Star"), {
      target: { value: "  Finish one thing a week " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updatePrefs).toHaveBeenCalledWith(
      { northStar: "Finish one thing a week" },
      expect.anything(),
    );
  });

  it("asks the server for the open tab's type, before its row limit", () => {
    render(<ReviewsView />);
    expect(reviewsMock).toHaveBeenLastCalledWith("daily");
    openTab("Weekly");
    expect(reviewsMock).toHaveBeenLastCalledWith("weekly");
  });

  it("labels a weekly review by its stored weekStart, not its date", () => {
    reviewsMock.mockReturnValue({
      isLoading: false,
      data: {
        reviews: [
          review({
            id: "w",
            type: "weekly",
            date: "2026-12-13T10:00:00.000Z",
            weekStart: "2026-12-07T00:00:00.000Z",
            priorities: ["A"],
          }),
        ],
      },
    });
    render(<ReviewsView />);
    openTab("Weekly");
    expect(screen.getByText("This week · Week of 7 Dec")).toBeTruthy();
    expect(screen.getByText("Weekly · Week of 7 Dec")).toBeTruthy();
  });

  it("keeps text typed while the North Star save is pending", () => {
    render(<ReviewsView />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("North Star");
    fireEvent.change(box, { target: { value: "Family first" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(box, { target: { value: "Family first, always" } });

    const [, opts] = updatePrefs.mock.calls[0] as [unknown, { onSuccess: () => void }];
    act(() => opts.onSuccess());
    expect((screen.getByLabelText("North Star") as HTMLTextAreaElement).value).toBe(
      "Family first, always",
    );
  });

  it("tells the user and keeps the draft when the North Star save fails", () => {
    render(<ReviewsView />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("North Star"), { target: { value: "Rest more" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const [, opts] = updatePrefs.mock.calls[0] as [unknown, { onError: () => void }];
    act(() => opts.onError());
    expect(notifyError).toHaveBeenCalledWith(
      "Could not save your North Star. Check your connection and try again.",
    );
    expect((screen.getByLabelText("North Star") as HTMLTextAreaElement).value).toBe("Rest more");
  });

  it("moves focus into the North Star editor and back to Edit", () => {
    render(<ReviewsView />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(document.activeElement).toBe(screen.getByLabelText("North Star"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit" }));
  });

  it("shows the newest weekly intentions as This week", () => {
    reviewsMock.mockReturnValue({
      isLoading: false,
      data: {
        reviews: [
          review({
            id: "w2",
            type: "weekly",
            date: "2026-12-07T10:00:00.000Z",
            priorities: ["A", "B"],
          }),
          review({
            id: "w1",
            type: "weekly",
            date: "2026-11-30T10:00:00.000Z",
            priorities: ["Old"],
          }),
        ],
      },
    });
    render(<ReviewsView />);
    openTab("Weekly");
    expect(screen.getByText(/^This week · Week of 7 Dec/)).toBeTruthy();
    expect(screen.getByText("A")).toBeTruthy();
  });

  it("expands a legacy review with challenges and mood, and a new review with no empty legacy headings", () => {
    reviewsMock.mockReturnValue({
      isLoading: false,
      data: {
        reviews: [review({ id: "old", wins: "Cooked", challenges: "Tabs", mood: 4, energy: 3 })],
      },
    });
    render(<ReviewsView />);

    fireEvent.click(screen.getAllByRole("button", { expanded: false })[0]);
    expect(screen.getByText("Challenges")).toBeTruthy();
    expect(screen.getByText("Tabs")).toBeTruthy();
    expect(screen.getByText("Mood Good · Energy Steady")).toBeTruthy();
    cleanup();

    reviewsMock.mockReturnValue({
      isLoading: false,
      data: { reviews: [review({ id: "new", wins: "Walked" })] },
    });
    render(<ReviewsView />);
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByText("Wins")).toBeTruthy();
    for (const heading of ["Challenges", "Learnings", "Gratitude", "Notes", "Intentions"]) {
      expect(screen.queryByText(heading)).toBeNull();
    }
    expect(screen.queryByText(/Mood|Energy/)).toBeNull();
  });
});
