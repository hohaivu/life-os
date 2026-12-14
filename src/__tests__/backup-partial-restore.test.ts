import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { StatefulBackupDb } from "./helpers/backup-fake-db";
import {
  makeFullDatabaseSnapshot,
  makePostRequest,
  type BackupRouteHandlers,
} from "./helpers/backup-fixtures";

const { mockRequireAuth } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", async () => {
  const { createStatefulBackupDb } = await import("./helpers/backup-fake-db");
  return { db: createStatefulBackupDb() };
});
vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));

import { db as mockedDb } from "@/lib/db";
import { Route as BackupRoute } from "@/routes/api/backup";

const db = mockedDb as unknown as StatefulBackupDb;

function getPostHandler() {
  const server = BackupRoute.options.server as { handlers?: BackupRouteHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("BackupRoute POST handler is missing");
  return post;
}

describe("/api/backup v2 partial restore & compatibility", () => {
  const t0 = new Date("2026-12-01T08:00:00.000Z");
  const t1 = new Date("2026-12-02T09:30:00.000Z");
  const t2 = new Date("2026-12-03T12:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({ userId: "user-1", via: "api-token" });
    db.seed({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores a v1 backup with omitted timestamps, clears core/cascade tables, preserves new tables, and strips legacy item.tags", async () => {
    const POST = getPostHandler();
    const snapSeed = makeFullDatabaseSnapshot();
    db.seed({
      ...snapSeed,
      domain: [{ id: "dom-old", key: "old", name: "Old", color: "#000", order: 0, createdAt: t0 }],
      item: [{ ...snapSeed.item[0], id: "item-old", domainId: "dom-old", projectId: null }],
      tag: [{ id: "tag-old", name: "old", color: "#000", createdAt: t0 }],
      tagOnItem: [{ itemId: "item-old", tagId: "tag-old" }],
      review: [{ ...snapSeed.review[0], id: "rev-old" }],
      reviewItem: [{ reviewId: "rev-old", itemId: "item-old", note: "Old note" }],
      reminder: [{ ...snapSeed.reminder[0], id: "rem-old", itemId: "item-old" }],
      setting: [{ id: "ai_api_key", value: "encrypted-secret" }],
    });

    const res = await POST({
      request: makePostRequest({
        version: 1,
        exportedAt: "2026-12-01T00:00:00.000Z",
        domains: [{ id: "dom-1", key: "life", name: "Life" }],
        tags: [{ id: "tag-1", name: "health" }],
        projects: [{ id: "proj-1", name: "Wellness", domainId: "dom-1" }],
        items: [
          {
            id: "item-1",
            type: "habit",
            title: "Run",
            domainId: "dom-1",
            projectId: "proj-1",
            tags: [{ itemId: "item-1", tagId: "tag-1", tag: { id: "tag-1", name: "health" } }],
          },
        ],
        links: [],
        reviews: [],
        habitLogs: [{ id: "hlog-1", itemId: "item-1", date: "2026-12-01T00:00:00.000Z", value: 1 }],
      }),
    });
    expect(res.status).toBe(200);

    const snap = db.snapshot();
    expect(snap.item).toHaveLength(1);
    expect(snap.item[0]).toMatchObject({ id: "item-1", title: "Run" });
    expect("tags" in snap.item[0]).toBe(false);
    expect(snap.reminder).toEqual([]);
    expect(snap.tagOnItem).toEqual([]);
    expect(snap.reviewItem).toEqual([]);
    expect(snap.financeAccount).toHaveLength(1);
    expect(snap.financeBudget).toHaveLength(1);
    expect(snap.financeTransaction).toHaveLength(1);
    expect(snap.userMemory).toHaveLength(1);
    expect(snap.pendingAction).toHaveLength(2);
    expect(snap.agentMessage).toHaveLength(2);
    expect(snap.checkIn).toHaveLength(2);
    expect(snap.focusSession).toHaveLength(2);
    expect(snap.setting).toEqual([{ id: "ai_api_key", value: "encrypted-secret" }]);
  });

  it("replaces CheckIn rows when a v2 file has checkIns and leaves them untouched when absent", async () => {
    const POST = getPostHandler();
    const base = makeFullDatabaseSnapshot();
    db.seed({ checkIn: base.checkIn });

    const untouched = await POST({ request: makePostRequest({ version: 2, userMemories: [] }) });
    expect(untouched.status).toBe(200);
    expect(db.snapshot().checkIn).toEqual(base.checkIn);

    const replaced = await POST({
      request: makePostRequest({
        version: 2,
        checkIns: [{ id: "checkin-9", energy: 1, valence: 2, createdAt: t0.toISOString() }],
      }),
    });
    expect(replaced.status).toBe(200);
    expect(db.snapshot().checkIn).toEqual([
      { id: "checkin-9", energy: 1, valence: 2, createdAt: t0 },
    ]);
  });

  it("replaces FocusSession rows when a v2 file has focusSessions and leaves them untouched when absent", async () => {
    const POST = getPostHandler();
    const base = makeFullDatabaseSnapshot();
    db.seed({ focusSession: base.focusSession });

    const untouched = await POST({ request: makePostRequest({ version: 2, userMemories: [] }) });
    expect(untouched.status).toBe(200);
    expect(db.snapshot().focusSession).toEqual(base.focusSession);

    const replaced = await POST({
      request: makePostRequest({
        version: 2,
        focusSessions: [
          {
            id: "focus-9",
            itemId: null,
            durationMinutes: 30,
            startedAt: t0.toISOString(),
            endedAt: null,
          },
        ],
      }),
    });
    expect(replaced.status).toBe(200);
    expect(db.snapshot().focusSession).toEqual([
      { id: "focus-9", itemId: null, durationMinutes: 30, startedAt: t0, endedAt: null },
    ]);
  });

  it("partial v2 financeAccounts restore without financeTransactions preserves transaction accountId FK, updates retained accounts, inserts new ones, and deletes unreferenced accounts", async () => {
    const POST = getPostHandler();
    const base = makeFullDatabaseSnapshot();
    db.seed({
      financeAccount: [
        ...base.financeAccount,
        {
          id: "acc-unused",
          name: "Unused Wallet",
          type: "cash",
          balance: new Prisma.Decimal("0"),
          currency: "VND",
          createdAt: t0,
          updatedAt: t0,
        },
      ],
      financeTransaction: base.financeTransaction,
    });

    const res = await POST({
      request: makePostRequest({
        version: 2,
        financeAccounts: [
          {
            id: "acc-1",
            name: "Updated Checking",
            type: "bank",
            createdAt: t0.toISOString(),
            updatedAt: t1.toISOString(),
          },
          {
            id: "acc-new",
            name: "Savings",
            type: "savings",
            balance: "5000000",
            currency: "VND",
            createdAt: t1.toISOString(),
            updatedAt: t1.toISOString(),
          },
        ],
      }),
    });
    expect(res.status).toBe(200);

    const snap = db.snapshot();
    expect(snap.financeTransaction).toHaveLength(1);
    expect(snap.financeTransaction[0].accountId).toBe("acc-1");
    expect(snap.financeAccount).toHaveLength(2);
    expect(snap.financeAccount.find((a) => a.id === "acc-1")).toMatchObject({
      id: "acc-1",
      name: "Updated Checking",
      balance: new Prisma.Decimal(0),
      currency: "VND",
    });
    expect(snap.financeAccount.find((a) => a.id === "acc-new")).toMatchObject({
      id: "acc-new",
      name: "Savings",
      balance: new Prisma.Decimal("5000000"),
    });
    expect(snap.financeAccount.find((a) => a.id === "acc-unused")).toBeUndefined();
  });

  it("rejects partial v2 financeAccounts restore that removes an account referenced by a preserved transaction without mutating DB", async () => {
    const POST = getPostHandler();
    const base = makeFullDatabaseSnapshot();
    db.seed({
      financeAccount: base.financeAccount,
      financeTransaction: base.financeTransaction,
      userMemory: base.userMemory,
    });
    const before = db.snapshot();

    for (const financeAccounts of [
      [],
      [
        {
          id: "acc-2",
          name: "Other",
          type: "cash",
          createdAt: t1.toISOString(),
          updatedAt: t1.toISOString(),
        },
      ],
    ]) {
      const res = await POST({
        request: makePostRequest({
          version: 2,
          financeAccounts,
          userMemories: [
            {
              id: "mem-2",
              category: "fact",
              key: "city",
              value: "HCM",
              createdAt: t1.toISOString(),
              updatedAt: t1.toISOString(),
            },
          ],
        }),
      });
      expect(res.status).toBe(409);
      expect(db.snapshot()).toEqual(before);
    }
  });

  it("preserves omitted reminders, tagOnItems, and reviewItems when renewing parents in v2, and clears them when explicitly empty", async () => {
    const POST = getPostHandler();
    db.seed(makeFullDatabaseSnapshot());

    const parentPayload = {
      version: 2,
      domains: [
        { id: "dom-1", key: "finance", name: "Finance Updated", createdAt: t0.toISOString() },
      ],
      projects: [
        {
          id: "proj-1",
          name: "Emergency Fund Updated",
          domainId: "dom-1",
          createdAt: t0.toISOString(),
          updatedAt: t2.toISOString(),
        },
      ],
      items: [
        {
          id: "item-1",
          type: "task",
          title: "Updated title",
          domainId: "dom-1",
          projectId: "proj-1",
          createdAt: t0.toISOString(),
          updatedAt: t2.toISOString(),
        },
        {
          id: "item-2",
          type: "habit",
          title: "Track expenses",
          domainId: "dom-1",
          createdAt: t0.toISOString(),
          updatedAt: t0.toISOString(),
        },
      ],
      tags: [{ id: "tag-1", name: "bills", createdAt: t0.toISOString() }],
      reviews: [
        {
          id: "rev-1",
          type: "daily",
          date: t1.toISOString(),
          createdAt: t0.toISOString(),
          updatedAt: t2.toISOString(),
        },
      ],
    };

    const preserveRes = await POST({ request: makePostRequest(parentPayload) });
    expect(preserveRes.status).toBe(200);

    const afterPreserve = db.snapshot();
    expect(afterPreserve.item[0]).toMatchObject({
      id: "item-1",
      title: "Updated title",
      content: null,
    });
    expect(afterPreserve.reminder).toHaveLength(1);
    expect(afterPreserve.reminder[0].id).toBe("rem-1");
    expect(afterPreserve.tagOnItem).toEqual([{ itemId: "item-1", tagId: "tag-1" }]);
    expect(afterPreserve.reviewItem).toEqual([
      { reviewId: "rev-1", itemId: "item-1", note: "Paid on time" },
    ]);
    expect(afterPreserve.link).toHaveLength(1);
    expect(afterPreserve.habitLog).toHaveLength(1);

    const clearRes = await POST({
      request: makePostRequest({
        ...parentPayload,
        reminders: [],
        tagOnItems: [],
        reviewItems: [],
      }),
    });
    expect(clearRes.status).toBe(200);

    const afterClear = db.snapshot();
    expect(afterClear.item).toHaveLength(2);
    expect(afterClear.tag).toHaveLength(1);
    expect(afterClear.review).toHaveLength(1);
    expect(afterClear.reminder).toEqual([]);
    expect(afterClear.tagOnItem).toEqual([]);
    expect(afterClear.reviewItem).toEqual([]);
  });

  it("rejects partial v2 restores that would orphan preserved reminders, tagOnItems, reviewItems, projects, or domains", async () => {
    const POST = getPostHandler();
    db.seed(makeFullDatabaseSnapshot());
    const before = db.snapshot();

    for (const payload of [
      { version: 2, items: [] },
      { version: 2, tags: [] },
      { version: 2, reviews: [] },
      { version: 2, projects: [] },
      { version: 2, domains: [] },
    ]) {
      const res = await POST({ request: makePostRequest(payload) });
      expect(res.status).toBe(409);
      expect(db.snapshot()).toEqual(before);
    }
  });

  it("produces identical persisted database state across two partial v2 restores at different system times", async () => {
    const POST = getPostHandler();
    const base = makeFullDatabaseSnapshot();
    db.seed({
      financeAccount: base.financeAccount,
      financeTransaction: base.financeTransaction,
    });

    const partialPayload = {
      version: 2,
      financeAccounts: [
        {
          id: "acc-1",
          name: "Main Bank",
          type: "bank",
          balance: "2000",
          currency: "VND",
          createdAt: t0.toISOString(),
          updatedAt: t1.toISOString(),
        },
        {
          id: "acc-2",
          name: "Cash",
          type: "cash",
          createdAt: t1.toISOString(),
          updatedAt: t1.toISOString(),
        },
      ],
      userMemories: [
        {
          id: "mem-9",
          category: "fact",
          key: "tz",
          value: "Asia/Ho_Chi_Minh",
          createdAt: t0.toISOString(),
          updatedAt: t1.toISOString(),
        },
      ],
    };

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    const res1 = await POST({ request: makePostRequest(partialPayload) });
    expect(res1.status).toBe(200);
    const snap1 = db.snapshot();

    vi.setSystemTime(new Date("2027-06-01T15:30:00.000Z"));
    const res2 = await POST({ request: makePostRequest(partialPayload) });
    expect(res2.status).toBe(200);
    const snap2 = db.snapshot();

    expect(snap2).toEqual(snap1);
  });
});
