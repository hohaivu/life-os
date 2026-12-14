// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { DashboardStatsDTO, ItemDTO } from "@/types/life-os";
import { TimeActionOverview } from "../time-action-overview";

const useItemsMock = vi.fn<() => { data?: { items: ItemDTO[] } }>();
const useStatsMock = vi.fn<() => { data?: Partial<DashboardStatsDTO> }>();

vi.mock("@/lib/hooks", () => ({
  useItems: () => useItemsMock(),
  useStats: () => useStatsMock(),
  useTodayKey: () => "2026-06-15",
}));

function makeTask(overrides: Partial<ItemDTO> & Pick<ItemDTO, "id" | "title">): ItemDTO {
  const nowIso = "2026-06-15T12:00:00.000Z";
  return {
    type: "task",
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

describe("TimeActionOverview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Monday, Jun 15, 2026
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders Earlier instead of Overdue without rose classes or days-ago text while keeping due dates visible", () => {
    useStatsMock.mockReturnValue({ data: undefined });
    useItemsMock.mockReturnValue({
      data: {
        items: [
          makeTask({
            id: "t-earlier",
            title: "Past due task",
            dueDate: new Date(2026, 5, 10, 9, 0, 0).toISOString(),
          }),
          makeTask({
            id: "t-today",
            title: "Today task",
            dueDate: new Date(2026, 5, 15, 15, 0, 0).toISOString(),
          }),
          makeTask({
            id: "t-done",
            title: "Finished task",
            status: "done",
            completedAt: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
          }),
        ],
      },
    });

    const { container } = render(<TimeActionOverview />);

    expect(screen.getByText("1 done · 1 due")).toBeTruthy();
    const earlierHeading = screen.getByText("Earlier");
    expect(earlierHeading.className).toContain("text-muted-foreground");

    const earlierButton = screen.getByText("Past due task").closest("button");
    const todayButton = screen.getByText("Today task").closest("button");
    expect(earlierButton).not.toBeNull();
    expect(todayButton).not.toBeNull();
    if (earlierButton) {
      expect(within(earlierButton).getByText("Jun 10")).toBeTruthy();
    }
    if (todayButton) {
      expect(within(todayButton).getByText("Today")).toBeTruthy();
    }

    expect(container.textContent).not.toMatch(/overdue|ago/i);
    expect(container.innerHTML).not.toMatch(/text-rose-500|bg-rose-500/);
  });
});
