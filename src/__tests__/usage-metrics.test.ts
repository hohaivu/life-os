import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/db", () => ({ db: {} }));

import { getSystemCost } from "@/lib/services/usage-metrics";

const TZ = "Asia/Ho_Chi_Minh"; // UTC+7
const NOW = new Date("2026-12-14T05:00:00.000Z"); // 12:00 local on 2026-12-14
const DAY_MS = 86_400_000;

type Since = { gte?: Date } | undefined;
type EventRow = { kind: string; surface: string; durationMs: number | null; createdAt: Date };

function fakePrisma(opts: { events?: EventRow[]; itemCreated?: Date[]; checkIns?: Date[] }) {
  const sinceFilter = (dates: Date[], since: Since) =>
    dates.filter((d) => !since?.gte || d >= since.gte);
  const dateSource = (dates: Date[]) => ({
    findMany: vi.fn(async ({ where }: { where: { createdAt: Since } }) =>
      sinceFilter(dates, where.createdAt).map((createdAt) => ({ createdAt })),
    ),
  });
  return {
    item: {
      findMany: vi.fn(async ({ where }: { where: { createdAt?: Since; completedAt?: unknown } }) =>
        where.completedAt
          ? []
          : sinceFilter(opts.itemCreated ?? [], where.createdAt).map((createdAt) => ({
              createdAt,
            })),
      ),
    },
    habitLog: dateSource([]),
    agentMessage: dateSource([]),
    checkIn: dateSource(opts.checkIns ?? []),
    usageEvent: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { kind: string | { in: string[] }; createdAt: { gte: Date } };
        }) =>
          (opts.events ?? []).filter(
            (e) =>
              (typeof where.kind === "string"
                ? e.kind === where.kind
                : where.kind.in.includes(e.kind)) && e.createdAt >= where.createdAt.gte,
          ),
      ),
    },
  } as unknown as PrismaClient;
}

// A local wall-clock time in Ho Chi Minh on a given date.
const local = (date: string, time: string) => new Date(`${date}T${time}:00+07:00`);

describe("getSystemCost", () => {
  it("returns empty metrics with null rate and null resume values when nothing happened", async () => {
    const cost = await getSystemCost(fakePrisma({}), NOW, TZ);
    expect(cost.upkeep7d.totalMinutes).toBe(0);
    expect(cost.abandonment30d).toMatchObject({ abandoned: 0, started: 0, rate: null });
    expect(cost.timeToResume).toEqual({
      daysSinceLastActive: null,
      lastResumeDays: null,
      medianResumeDays: null,
      resumeCount: 0,
    });
  });

  it("sums upkeep minutes per surface inside the 7-day window only", async () => {
    const at = (msAgo: number) => new Date(NOW.getTime() - msAgo);
    const cost = await getSystemCost(
      fakePrisma({
        events: [
          { kind: "upkeep", surface: "inbox", durationMs: 90_000, createdAt: at(DAY_MS) },
          { kind: "upkeep", surface: "inbox", durationMs: 60_000, createdAt: at(2 * DAY_MS) },
          { kind: "upkeep", surface: "check_in", durationMs: 5_000, createdAt: at(1000) },
          { kind: "upkeep", surface: "proposals", durationMs: 600_000, createdAt: at(7 * DAY_MS) },
          // just outside the window
          {
            kind: "upkeep",
            surface: "fix_data",
            durationMs: 600_000,
            createdAt: at(7 * DAY_MS + 1),
          },
        ],
      }),
      NOW,
      TZ,
    );
    expect(cost.upkeep7d.minutes).toEqual({ check_in: 0, inbox: 3, proposals: 10, fix_data: 0 });
    expect(cost.upkeep7d.totalMinutes).toBe(13);
  });

  it("computes abandonment as abandoned / (saved + abandoned) per surface and overall", async () => {
    const recent = new Date(NOW.getTime() - DAY_MS);
    const old = new Date(NOW.getTime() - 31 * DAY_MS);
    const ev = (kind: string, surface: string, createdAt = recent) => ({
      kind,
      surface,
      durationMs: null,
      createdAt,
    });
    const cost = await getSystemCost(
      fakePrisma({
        events: [
          ev("entry_saved", "quick_capture"),
          ev("entry_saved", "quick_capture"),
          ev("entry_abandoned", "quick_capture"),
          ev("entry_abandoned", "item_editor"),
          ev("entry_abandoned", "item_editor", old),
        ],
      }),
      NOW,
      TZ,
    );
    expect(cost.abandonment30d).toEqual({
      abandoned: 2,
      started: 4,
      rate: 0.5,
      bySurface: {
        quick_capture: { abandoned: 1, started: 3 },
        item_editor: { abandoned: 1, started: 1 },
      },
    });
  });

  it("uses local day keys: 23:30 and 00:30 next day are consecutive days, not an absence", async () => {
    const cost = await getSystemCost(
      fakePrisma({ itemCreated: [local("2026-12-12", "23:30"), local("2026-12-13", "00:30")] }),
      NOW,
      TZ,
    );
    // Both instants fall on the same UTC day (2026-12-12), but on two local days.
    expect(cost.timeToResume).toEqual({
      daysSinceLastActive: 1,
      lastResumeDays: null,
      medianResumeDays: null,
      resumeCount: 0,
    });
  });

  it("takes absence gaps of 2+ local days, the last one and their median, with check-ins as activity", async () => {
    const cost = await getSystemCost(
      fakePrisma({
        itemCreated: [
          local("2026-11-01", "09:00"),
          local("2026-11-02", "09:00"), // consecutive: no absence
          local("2026-11-12", "09:00"), // gap 10
          local("2026-11-14", "09:00"), // gap 2
        ],
        checkIns: [local("2026-12-10", "08:00"), local("2025-01-01", "08:00")], // gap 26; the old one is outside 90 d
      }),
      NOW,
      TZ,
    );
    expect(cost.timeToResume).toEqual({
      daysSinceLastActive: 4,
      lastResumeDays: 26,
      medianResumeDays: 10,
      resumeCount: 3,
    });
  });
});
