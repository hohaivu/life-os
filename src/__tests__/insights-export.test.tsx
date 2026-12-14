import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import type { InsightsResponse } from "@/types/life-os";

const mockInsightsData: InsightsResponse = {
  reviewCount: 4,
  moodTrend: [{ date: "2026-06-14T00:00:00.000Z", mood: 4, energy: 4, type: "daily" }],
  dailyActivity: [{ date: "2026-06-14T00:00:00.000Z", created: 3, completed: 2 }],
  habitMatrix: [
    {
      id: "hab-1",
      title: "Walk",
      consistency: 80,
      days: [{ date: "2026-06-14T00:00:00.000Z", done: true }],
    },
  ],
  finance: {
    income: 1000000,
    expenses: 400000,
    net: 600000,
    subscriptions: 0,
    savingsGoals: [],
  },
  projectHealth: [],
  systemCost: {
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
  },
};

vi.mock("@/lib/hooks", () => ({
  useInsights: () => ({ data: mockInsightsData, isLoading: false }),
  downloadCSV: vi.fn(),
  useRunScheduler: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/store/life-os", () => ({
  useLifeOS: () => ({ openProject: vi.fn(), currency: "VND" }),
}));

vi.mock("recharts", () => {
  const PassThrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Empty = () => null;
  return {
    ResponsiveContainer: PassThrough,
    LineChart: Empty,
    AreaChart: Empty,
    Line: Empty,
    Area: Empty,
    XAxis: Empty,
    YAxis: Empty,
    Tooltip: Empty,
    CartesianGrid: Empty,
  };
});

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <div className={className}>{children}</div>
    ),
    button: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <button className={className}>{children}</button>
    ),
  },
}));

import { InsightsView } from "@/components/life-os/views/insights-view";

describe("InsightsView mobile export controls", () => {
  it("renders every CSV export control with a visible label, explicit accessible name, and wrapping container", () => {
    const html = renderToStaticMarkup(<InsightsView />);

    for (const label of ["Finances", "Transactions", "Reviews", "All items"]) {
      expect(html).toContain(`aria-label="Export ${label} CSV"`);
      expect(html).toContain(`<span>${label}</span>`);
    }

    expect(html).not.toContain("hidden sm:inline");
    expect(html).toContain("flex-wrap");
  });
});
