// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import type { SystemCostDTO } from "@/types/life-os";
import { SystemCostCard } from "../system-cost-card";

const FILLED: SystemCostDTO = {
  upkeep7d: { minutes: { check_in: 9, inbox: 18, proposals: 12, fix_data: 7 }, totalMinutes: 46 },
  abandonment30d: {
    abandoned: 13,
    started: 72,
    rate: 13 / 72,
    bySurface: {
      quick_capture: { abandoned: 9, started: 50 },
      item_editor: { abandoned: 4, started: 22 },
    },
  },
  timeToResume: { daysSinceLastActive: 2, lastResumeDays: 6, medianResumeDays: 41, resumeCount: 3 },
};

const EMPTY: SystemCostDTO = {
  upkeep7d: { minutes: { check_in: 0, inbox: 0, proposals: 0, fix_data: 0 }, totalMinutes: 0 },
  abandonment30d: {
    abandoned: 0,
    started: 0,
    rate: null,
    bySurface: {
      quick_capture: { abandoned: 0, started: 0 },
      item_editor: { abandoned: 0, started: 0 },
    },
  },
  timeToResume: {
    daysSinceLastActive: null,
    lastResumeDays: null,
    medianResumeDays: null,
    resumeCount: 0,
  },
};

const rowValue = (label: string) =>
  screen.getByText(label).parentElement?.lastElementChild?.textContent;

describe("SystemCostCard", () => {
  afterEach(cleanup);

  it("renders the filled state", () => {
    render(<SystemCostCard data={FILLED} />);
    expect(screen.getByText("46 min")).toBeTruthy();
    expect(rowValue("Inbox triage")).toBe("18 min");
    expect(rowValue("Days since last active")).toBe("2 days");
    expect(rowValue("Median comeback gap (90 days)")).toBe("41 days");
    expect(screen.getByText("18%")).toBeTruthy();
    expect(rowValue("Quick Capture")).toBe("9 / 50");
    expect(rowValue("New-item editor")).toBe("4 / 22");
  });

  it("renders dashes in the empty state", () => {
    render(<SystemCostCard data={EMPTY} />);
    expect(screen.getByText("— min")).toBeTruthy();
    expect(rowValue("Fixing data")).toBe("—");
    expect(rowValue("Last gap after absence")).toBe("—");
    expect(screen.getByText("—%")).toBeTruthy();
    expect(rowValue("Quick Capture")).toBe("— / —");
  });
});
