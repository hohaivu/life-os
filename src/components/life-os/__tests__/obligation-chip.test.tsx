// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { ObligationChips, ObligationItemHeader, getObligationEyebrow } from "../obligation-chip";

describe("ObligationChip & ObligationChips", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Sunday, Dec 13, 2026 local noon
    vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders soft date, future real deadline, promised-to name, and past real deadline without rose/amber/red classes", () => {
    const { container } = render(
      <div className="space-y-4">
        <ObligationItemHeader
          eyebrow={getObligationEyebrow({
            dueDate: new Date(2026, 11, 15, 9, 0, 0),
            hardDeadline: false,
            promisedTo: null,
          })}
          title={<h3>Đọc sách về thiết kế</h3>}
          dueDate={new Date(2026, 11, 15, 9, 0, 0)}
          hardDeadline={false}
          promisedTo={null}
        />
        <ObligationChips dueDate={new Date(2026, 11, 18, 9, 0, 0)} hardDeadline promisedTo="Minh" />
        <ObligationChips dueDate={new Date(2026, 11, 9, 9, 0, 0)} hardDeadline promisedTo={null} />
      </div>,
    );

    expect(screen.getByText("Chi tiết · Dự kiến")).toBeTruthy();
    const softChip = screen.getByText("Dự kiến 15/12");
    expect(softChip.getAttribute("data-kind")).toBe("soft");

    const realChip = screen.getByText("Hạn thật · 18/12");
    expect(realChip.getAttribute("data-kind")).toBe("real");
    expect(realChip.className).toContain("text-commit");
    expect(realChip.className).toContain("border-commit");

    const promisedChip = screen.getByText("Hứa với Minh");
    expect(promisedChip.getAttribute("data-kind")).toBe("promised");

    const pastChip = screen.getByText("Đã qua hạn thật · 09/12");
    expect(pastChip.getAttribute("data-kind")).toBe("past");
    expect(pastChip.className).toContain("border-dashed");

    expect(container.textContent).not.toMatch(/ago|days late|overdue|trễ \d+/i);
    expect(container.innerHTML).not.toMatch(/rose-|amber-|orange-|red-/);
  });
});
