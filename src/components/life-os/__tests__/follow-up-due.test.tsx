// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ItemDTO } from "@/types/life-os";
import { useLifeOS } from "@/store/life-os";
import { FollowUpDue } from "../follow-up-due";

const useItemsMock = vi.fn<() => { data?: { items: ItemDTO[] } }>();

vi.mock("@/lib/hooks", () => ({
  useItems: () => useItemsMock(),
}));

function makeContact(overrides: Partial<ItemDTO> & Pick<ItemDTO, "id" | "title">): ItemDTO {
  const nowIso = "2026-06-15T12:00:00.000Z";
  return {
    type: "contact",
    content: null,
    domainId: null,
    projectId: null,
    status: "active",
    commitment: "commit",
    hardDeadline: false,
    promisedTo: null,
    priority: 0,
    energy: 0,
    startDate: null,
    dueDate: null,
    scheduledAt: null,
    completedAt: null,
    durationMinutes: null,
    timeBlockStart: null,
    timeBlockEnd: null,
    allDay: false,
    rescheduleCount: 0,
    lastSlipReason: null,
    recurrenceRule: null,
    externalEventId: null,
    externalCalendarId: null,
    externalEtag: null,
    metadata: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

describe("FollowUpDue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useLifeOS.setState({ itemDetailId: null });
  });

  it("renders a contact without lastContact cleanly with no 999, ago, Overdue, Due, or rose/amber classes", () => {
    useItemsMock.mockReturnValue({
      data: {
        items: [
          makeContact({
            id: "c-no-last",
            title: "Minh Nguyen",
            metadata: { relationship: "friend" },
          }),
        ],
      },
    });

    const { container } = render(<FollowUpDue />);

    expect(screen.getByText("Reconnect")).toBeTruthy();
    expect(screen.getByText("Minh Nguyen")).toBeTruthy();
    expect(screen.getByText("friend")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Reach out" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Coming up" })).toBeNull();
    expect(container.textContent).not.toContain("999");
    expect(container.textContent).not.toMatch(/ago|overdue|\bdue\b/i);
    expect(container.innerHTML).not.toMatch(/rose-|amber-/);
  });

  it("keeps contact selection, sort order, and detail-open click behavior while hiding day counts", () => {
    const dayMs = 86400000;
    const now = new Date(2026, 5, 15, 12, 0, 0).getTime();

    useItemsMock.mockReturnValue({
      data: {
        items: [
          makeContact({
            id: "newer-due",
            title: "Newer Due",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 35 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "upcoming-contact",
            title: "Upcoming Contact",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 5 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "no-last",
            title: "No Last Contact",
            metadata: { relationship: "friend" },
          }),
          makeContact({
            id: "older-due",
            title: "Older Due",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 50 * dayMs).toISOString(),
            },
          }),
        ],
      },
    });

    const { container } = render(<FollowUpDue />);

    expect(screen.getByText("Reconnect")).toBeTruthy();
    expect(screen.getByText("3 people to reach out to")).toBeTruthy();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("No Last Contact"),
      expect.stringContaining("Older Due"),
      expect.stringContaining("Newer Due"),
      expect.stringContaining("Upcoming Contact"),
    ]);

    expect(container.textContent).not.toContain("999");
    expect(container.textContent).not.toMatch(/ago|overdue|\bdue\b|\bin \d+d\b/i);

    fireEvent.click(buttons[0]);
    expect(useLifeOS.getState().itemDetailId).toBe("no-last");
  });

  it("separates capped reach-out contacts and upcoming contacts into neutral accessible groups", () => {
    const dayMs = 86400000;
    const now = new Date(2026, 5, 15, 12, 0, 0).getTime();

    useItemsMock.mockReturnValue({
      data: {
        items: [
          makeContact({
            id: "due-1",
            title: "Due One",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 60 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "due-2",
            title: "Due Two",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 55 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "due-3",
            title: "Due Three",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 50 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "due-4",
            title: "Due Four",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 45 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "due-5",
            title: "Due Five",
            metadata: {
              relationship: "friend",
              lastContact: new Date(now - 40 * dayMs).toISOString(),
            },
          }),
          makeContact({
            id: "upcoming-1",
            title: "Upcoming Friend",
            metadata: {
              relationship: "colleague",
              lastContact: new Date(now - 3 * dayMs).toISOString(),
            },
          }),
        ],
      },
    });

    const { container } = render(<FollowUpDue />);

    expect(screen.getByText("5 people to reach out to")).toBeTruthy();

    const reachOutGroup = screen.getByRole("group", { name: "Reach out" });
    const reachOutButtons = within(reachOutGroup).getAllByRole("button");
    expect(reachOutButtons).toHaveLength(4);
    expect(within(reachOutGroup).queryByText("Upcoming Friend")).toBeNull();

    const comingUpGroup = screen.getByRole("group", { name: "Coming up" });
    const comingUpButtons = within(comingUpGroup).getAllByRole("button");
    expect(comingUpButtons).toHaveLength(1);
    expect(within(comingUpGroup).getByText("Upcoming Friend")).toBeTruthy();

    expect(container.textContent).not.toMatch(/ago|overdue|\bdue\b|\bin \d+d\b/i);
    expect(container.innerHTML).not.toMatch(/rose-|amber-/);
  });
});
