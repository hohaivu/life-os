import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { computeMonthlySummary } from "@/lib/services/finance";
import { runScheduler } from "@/lib/services/scheduler";

interface StoredItem {
  id: string;
  type: string;
  title: string;
  content: string | null;
  domainId: string | null;
  projectId: string | null;
  status: string;
  commitment: string;
  hardDeadline: boolean;
  promisedTo: string | null;
  priority: number;
  energy: number;
  startDate: Date | null;
  dueDate: Date | null;
  scheduledAt: Date | null;
  completedAt: Date | null;
  durationMinutes: number | null;
  timeBlockStart: Date | null;
  timeBlockEnd: Date | null;
  rescheduleCount: number;
  lastSlipReason: string | null;
  recurrenceRule: string | null;
  metadata: string | null;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
}

interface NestedTagCreateEntry {
  tag: {
    connectOrCreate: {
      where: { name: string };
      create: { name: string };
    };
  };
}

interface NestedTagMutation {
  deleteMany?: Record<string, never>;
  create?: NestedTagCreateEntry[];
}

interface ItemIncludeSpec {
  domain?: unknown;
  project?: unknown;
  tags?: unknown;
}

interface RouteServerHandlers {
  GET?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
  POST?: (ctx: { request: Request }) => Promise<Response>;
  PATCH?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
}

interface PayRouteServerHandlers {
  POST?: (ctx: { request: Request; params: { id: string } }) => Promise<Response>;
}

interface StoredTransaction {
  id: string;
  kind: string;
  amount: number;
  currency: string;
  category: string;
  note: string | null;
  occurredAt: Date;
}

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    user: {
      findFirst: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
    },
    item: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    financeTransaction: {
      create: vi.fn(),
    },
    financeBudget: {
      findMany: vi.fn(async () => []),
    },
    $transaction: vi.fn(),
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as InstallmentPayRoute } from "@/routes/api/finance/installments/$id/pay";
import { Route as InboxRoute } from "@/routes/api/inbox";
import { Route as ItemByIdRoute } from "@/routes/api/items/$id/index";
import { Route as ItemsRoute } from "@/routes/api/items/index";

function getItemsPostHandler() {
  const server = ItemsRoute.options.server as { handlers?: RouteServerHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("ItemsRoute POST handler is missing");
  return post;
}

function getInboxPostHandler() {
  const server = InboxRoute.options.server as { handlers?: RouteServerHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("InboxRoute POST handler is missing");
  return post;
}

function getInstallmentPayPostHandler() {
  const server = InstallmentPayRoute.options.server as
    | { handlers?: PayRouteServerHandlers }
    | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("InstallmentPayRoute POST handler is missing");
  return post;
}

function getItemByIdHandlers() {
  const server = ItemByIdRoute.options.server as { handlers?: RouteServerHandlers } | undefined;
  const get = server?.handlers?.GET;
  const patch = server?.handlers?.PATCH;
  if (!get || !patch) throw new Error("ItemByIdRoute GET/PATCH handlers are missing");
  return { GET: get, PATCH: patch };
}

function installInMemoryRestItemDb() {
  const items = new Map<string, StoredItem>();
  const transactions: StoredTransaction[] = [];
  let seq = 0;
  let txSeq = 0;

  mockDb.user.findFirst.mockResolvedValue({ id: "user-1" });
  mockDb.setting.findUnique.mockResolvedValue({
    id: "prefs-user-1",
    value: JSON.stringify({ currency: "VND" }),
  });

  function applyTagsMutation(existingTags: string[], mutation?: NestedTagMutation): string[] {
    if (!mutation) return existingTags;
    const next = mutation.deleteMany ? [] : [...existingTags];
    for (const entry of mutation.create ?? []) {
      const name = entry.tag.connectOrCreate.where.name;
      if (next.includes(name)) {
        throw new Error(`Unique constraint failed on TagOnItem for tag "${name}"`);
      }
      next.push(name);
    }
    return next;
  }

  function serializeWithInclude(item: StoredItem, include?: ItemIncludeSpec) {
    const out: Record<string, unknown> = { ...item };
    if (include?.domain) out.domain = null;
    if (include?.project) out.project = null;
    if (include?.tags) {
      out.tags = item.tags.map((name) => ({ tag: { name } }));
    }
    return out;
  }

  function projectItem(
    item: StoredItem,
    opts?: { select?: Record<string, boolean>; include?: ItemIncludeSpec },
  ) {
    if (opts?.select) {
      const selected: Record<string, unknown> = {};
      for (const [key, enabled] of Object.entries(opts.select)) {
        if (enabled && key in item) {
          selected[key] = item[key as keyof StoredItem];
        }
      }
      return selected;
    }
    return serializeWithInclude(item, opts?.include);
  }

  mockDb.item.create.mockImplementation(
    async ({
      data,
      include,
    }: {
      data: Partial<Omit<StoredItem, "tags">> & { tags?: NestedTagMutation };
      include?: ItemIncludeSpec;
    }) => {
      const now = new Date();
      const created: StoredItem = {
        id: data.id ?? `item-${++seq}`,
        type: data.type ?? "note",
        title: data.title ?? "",
        content: data.content ?? null,
        domainId: data.domainId ?? null,
        projectId: data.projectId ?? null,
        status: data.status ?? "active",
        commitment: data.commitment ?? "commit",
        hardDeadline: data.hardDeadline ?? false,
        promisedTo: data.promisedTo ?? null,
        priority: data.priority ?? 0,
        energy: data.energy ?? 0,
        startDate: data.startDate ?? null,
        dueDate: data.dueDate ?? null,
        scheduledAt: data.scheduledAt ?? null,
        completedAt: data.completedAt ?? null,
        durationMinutes: data.durationMinutes ?? null,
        timeBlockStart: data.timeBlockStart ?? null,
        timeBlockEnd: data.timeBlockEnd ?? null,
        rescheduleCount: data.rescheduleCount ?? 0,
        lastSlipReason: data.lastSlipReason ?? null,
        recurrenceRule: data.recurrenceRule ?? null,
        metadata: data.metadata ?? null,
        tags: applyTagsMutation([], data.tags),
        createdAt: data.createdAt ?? now,
        updatedAt: data.updatedAt ?? now,
      };
      items.set(created.id, created);
      return serializeWithInclude(created, include);
    },
  );

  mockDb.item.findUnique.mockImplementation(
    async ({
      where,
      include,
      select,
    }: {
      where: { id: string };
      include?: ItemIncludeSpec;
      select?: Record<string, boolean>;
    }) => {
      const found = items.get(where.id);
      return found ? projectItem(found, { select, include }) : null;
    },
  );

  mockDb.item.findMany.mockImplementation(
    async ({
      where,
      select,
    }: {
      where?: {
        type?: string;
        status?: string | { not?: string };
        dueDate?: { lt?: Date };
        recurrenceRule?: { not?: null };
      };
      select?: Record<string, boolean>;
    } = {}) => {
      const rows = Array.from(items.values()).filter((item) => {
        if (where?.type && item.type !== where.type) return false;
        if (typeof where?.status === "string" && item.status !== where.status) return false;
        if (
          where?.status &&
          typeof where.status === "object" &&
          where.status.not &&
          item.status === where.status.not
        ) {
          return false;
        }
        if (where?.dueDate?.lt) {
          if (!item.dueDate || item.dueDate >= where.dueDate.lt) return false;
        }
        if (where?.recurrenceRule?.not === null && item.recurrenceRule === null) return false;
        return true;
      });
      return rows.map((row) => projectItem(row, { select }));
    },
  );

  mockDb.item.update.mockImplementation(
    async ({
      where,
      data,
      include,
      select,
    }: {
      where: { id: string };
      data: Partial<Omit<StoredItem, "tags">> & { tags?: NestedTagMutation };
      include?: ItemIncludeSpec;
      select?: Record<string, boolean>;
    }) => {
      const existing = items.get(where.id);
      if (!existing) throw new Error(`Item not found: ${where.id}`);
      const nextTags = applyTagsMutation(existing.tags, data.tags);
      const updated: StoredItem = {
        ...existing,
        ...(data.type !== undefined ? { type: data.type } : {}),
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.content !== undefined ? { content: data.content } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.commitment !== undefined ? { commitment: data.commitment } : {}),
        ...(data.hardDeadline !== undefined ? { hardDeadline: data.hardDeadline } : {}),
        ...(data.promisedTo !== undefined ? { promisedTo: data.promisedTo } : {}),
        ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
        ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
        ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
        ...(data.recurrenceRule !== undefined ? { recurrenceRule: data.recurrenceRule } : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
        tags: nextTags,
        updatedAt: new Date(existing.updatedAt.getTime() + 1000),
      };
      items.set(updated.id, updated);
      return projectItem(updated, { select, include });
    },
  );

  function cloneStoredItem(item: StoredItem): StoredItem {
    return {
      ...item,
      tags: [...item.tags],
      startDate: item.startDate ? new Date(item.startDate.getTime()) : null,
      dueDate: item.dueDate ? new Date(item.dueDate.getTime()) : null,
      scheduledAt: item.scheduledAt ? new Date(item.scheduledAt.getTime()) : null,
      completedAt: item.completedAt ? new Date(item.completedAt.getTime()) : null,
      timeBlockStart: item.timeBlockStart ? new Date(item.timeBlockStart.getTime()) : null,
      timeBlockEnd: item.timeBlockEnd ? new Date(item.timeBlockEnd.getTime()) : null,
      createdAt: new Date(item.createdAt.getTime()),
      updatedAt: new Date(item.updatedAt.getTime()),
    };
  }

  function sameNullableDate(a: Date | null, b: Date | null): boolean {
    return (a ? a.getTime() : null) === (b ? b.getTime() : null);
  }

  mockDb.item.updateMany.mockImplementation(
    async ({
      where,
      data,
    }: {
      where: {
        id?: string;
        type?: string;
        status?: string;
        metadata?: string | null;
        startDate?: Date | null;
        dueDate?: Date | null;
        recurrenceRule?: string | null;
      };
      data: Partial<Omit<StoredItem, "tags">>;
    }) => {
      let count = 0;
      for (const [id, existing] of items.entries()) {
        if (where.id !== undefined && existing.id !== where.id) continue;
        if (where.type !== undefined && existing.type !== where.type) continue;
        if (where.status !== undefined && existing.status !== where.status) continue;
        if (where.metadata !== undefined && existing.metadata !== where.metadata) continue;
        if (
          where.startDate !== undefined &&
          !sameNullableDate(existing.startDate, where.startDate)
        ) {
          continue;
        }
        if (where.dueDate !== undefined && !sameNullableDate(existing.dueDate, where.dueDate)) {
          continue;
        }
        if (
          where.recurrenceRule !== undefined &&
          existing.recurrenceRule !== where.recurrenceRule
        ) {
          continue;
        }
        const nextItem: StoredItem = {
          ...existing,
          updatedAt: new Date(existing.updatedAt.getTime() + 1000),
        };
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined && key in nextItem) {
            (nextItem as unknown as Record<string, unknown>)[key] = value;
          }
        }
        items.set(id, nextItem);
        count++;
      }
      return { count };
    },
  );

  mockDb.financeTransaction.create.mockImplementation(
    async ({ data }: { data: Omit<StoredTransaction, "id"> }) => {
      if (Number(data.amount) > 999_999_999_999.99) {
        throw new Error("Numeric field overflow for Decimal(14,2)");
      }
      const created: StoredTransaction = {
        id: `tx-${++txSeq}`,
        kind: data.kind,
        amount: data.amount,
        currency: data.currency,
        category: data.category,
        note: data.note ?? null,
        occurredAt: data.occurredAt,
      };
      transactions.push(created);
      return created;
    },
  );

  mockDb.$transaction.mockImplementation(async <T>(fn: (tx: typeof mockDb) => Promise<T>) => {
    const undoStack: Array<() => void> = [];
    const txClient = {
      ...mockDb,
      item: {
        ...mockDb.item,
        create: async (args: Parameters<typeof mockDb.item.create>[0]) => {
          const created = (await mockDb.item.create(args)) as StoredItem;
          undoStack.push(() => {
            items.delete(created.id);
          });
          return created;
        },
        update: async (args: Parameters<typeof mockDb.item.update>[0]) => {
          const id = (args as { where: { id: string } }).where.id;
          const prev = items.get(id);
          const prevClone = prev ? cloneStoredItem(prev) : undefined;
          const updated = await mockDb.item.update(args);
          if (prevClone) {
            undoStack.push(() => {
              items.set(id, prevClone);
            });
          }
          return updated;
        },
        updateMany: async (args: Parameters<typeof mockDb.item.updateMany>[0]) => {
          const beforeSnapshots = new Map<string, StoredItem>();
          for (const [id, item] of items.entries()) {
            beforeSnapshots.set(id, cloneStoredItem(item));
          }
          const res = (await mockDb.item.updateMany(args)) as { count: number };
          if (res.count > 0) {
            const targetId = (args as { where?: { id?: string } }).where?.id;
            if (targetId && beforeSnapshots.has(targetId)) {
              const prevClone = beforeSnapshots.get(targetId)!;
              undoStack.push(() => {
                items.set(targetId, prevClone);
              });
            }
          }
          return res;
        },
      },
      financeTransaction: {
        ...mockDb.financeTransaction,
        create: async (args: Parameters<typeof mockDb.financeTransaction.create>[0]) => {
          const created = (await mockDb.financeTransaction.create(args)) as StoredTransaction;
          undoStack.push(() => {
            const idx = transactions.findIndex((t) => t.id === created.id);
            if (idx >= 0) transactions.splice(idx, 1);
          });
          return created;
        },
      },
    } as unknown as typeof mockDb;

    try {
      return await fn(txClient);
    } catch (err) {
      for (let i = undoStack.length - 1; i >= 0; i--) {
        undoStack[i]();
      }
      throw err;
    }
  });

  return { items, transactions };
}

function readTagNames(payload: { tags?: Array<{ tag: { name: string } }> }): string[] {
  return (payload.tags ?? []).map((entry) => entry.tag.name);
}

function jsonRequest(url: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("REST /api/items tag preservation", () => {
  let store: ReturnType<typeof installInMemoryRestItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    store = installInMemoryRestItemDb();
  });

  it("preserves omitted, empty, mixed-case, and duplicate tagNames on POST /api/items", async () => {
    const POST = getItemsPostHandler();

    const omittedRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "note",
        title: "No tags",
      }),
    });
    expect(omittedRes.status).toBe(200);
    const omittedBody = await omittedRes.json();
    expect(readTagNames(omittedBody)).toEqual([]);
    expect(store.items.get(omittedBody.id)?.tags).toEqual([]);
    expect(mockDb.item.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ tags: expect.anything() }),
      }),
    );

    const emptyRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "note",
        title: "Empty tags",
        tagNames: [],
      }),
    });
    expect(emptyRes.status).toBe(200);
    const emptyBody = await emptyRes.json();
    expect(readTagNames(emptyBody)).toEqual([]);
    expect(mockDb.item.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ tags: expect.anything() }),
      }),
    );

    const mixedCaseRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "note",
        title: "Mixed case tags",
        tagNames: [" Research ", "Work"],
      }),
    });
    expect(mixedCaseRes.status).toBe(200);
    const mixedCaseBody = await mixedCaseRes.json();
    expect(readTagNames(mixedCaseBody)).toEqual(["Research", "Work"]);
    expect(store.items.get(mixedCaseBody.id)?.tags).toEqual(["Research", "Work"]);

    const caseDistinctRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "note",
        title: "Case distinct tags",
        tagNames: ["Research", "research"],
      }),
    });
    expect(caseDistinctRes.status).toBe(200);
    const caseDistinctBody = await caseDistinctRes.json();
    expect(readTagNames(caseDistinctBody)).toEqual(["Research", "research"]);
    expect(store.items.get(caseDistinctBody.id)?.tags).toEqual(["Research", "research"]);

    await expect(
      POST({
        request: jsonRequest("http://localhost/api/items", "POST", {
          type: "note",
          title: "Exact duplicate tags",
          tagNames: ["Research", "Research"],
        }),
      }),
    ).rejects.toThrow('Unique constraint failed on TagOnItem for tag "Research"');
  });

  it("preserves mixed-case spelling, duplicate handling, and pre-replacement PATCH response snapshot", async () => {
    const POST = getItemsPostHandler();
    const { GET, PATCH } = getItemByIdHandlers();

    const createRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "note",
        title: "Editor item",
        tagNames: ["Research"],
      }),
    });
    const created = await createRes.json();
    const itemId = created.id as string;

    // 1) Omitted tagNames: single update without touching tags
    vi.clearAllMocks();
    const omittedPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${itemId}`, "PATCH", {
        title: "Editor item v2",
      }),
      params: { id: itemId },
    });
    expect(omittedPatch.status).toBe(200);
    const omittedPatchBody = await omittedPatch.json();
    expect(readTagNames(omittedPatchBody)).toEqual(["Research"]);
    expect(store.items.get(itemId)?.tags).toEqual(["Research"]);
    expect(mockDb.item.update).toHaveBeenCalledTimes(1);

    // 2) Editor round-trip submitting existing ["Research"] alongside an unrelated edit keeps exact spelling
    const roundTripPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${itemId}`, "PATCH", {
        title: "Editor item v3",
        tagNames: ["Research"],
      }),
      params: { id: itemId },
    });
    expect(roundTripPatch.status).toBe(200);
    expect(readTagNames(await roundTripPatch.json())).toEqual(["Research"]);
    expect(store.items.get(itemId)?.tags).toEqual(["Research"]);

    // 3) Replace tags: PATCH returns pre-replacement snapshot ["Research"], while stored/GET has ["DeepWork", "deepwork"]
    const replacePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${itemId}`, "PATCH", {
        tagNames: ["DeepWork", "deepwork"],
      }),
      params: { id: itemId },
    });
    expect(replacePatch.status).toBe(200);
    expect(readTagNames(await replacePatch.json())).toEqual(["Research"]);
    expect(store.items.get(itemId)?.tags).toEqual(["DeepWork", "deepwork"]);

    const getAfterReplace = await GET({
      request: new Request(`http://localhost/api/items/${itemId}`),
      params: { id: itemId },
    });
    expect(readTagNames(await getAfterReplace.json())).toEqual(["DeepWork", "deepwork"]);

    // 4) Exact duplicate tagNames are forwarded without deduplication and fail unique constraint
    await expect(
      PATCH({
        request: jsonRequest(`http://localhost/api/items/${itemId}`, "PATCH", {
          tagNames: ["Dup", "Dup"],
        }),
        params: { id: itemId },
      }),
    ).rejects.toThrow('Unique constraint failed on TagOnItem for tag "Dup"');

    // 5) Clear tags with []: PATCH returns pre-replacement snapshot, while stored/GET has []
    const clearPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${itemId}`, "PATCH", {
        tagNames: [],
      }),
      params: { id: itemId },
    });
    expect(clearPatch.status).toBe(200);
    expect(readTagNames(await clearPatch.json())).toEqual(["DeepWork", "deepwork"]);
    expect(store.items.get(itemId)?.tags).toEqual([]);

    const getAfterClear = await GET({
      request: new Request(`http://localhost/api/items/${itemId}`),
      params: { id: itemId },
    });
    expect(readTagNames(await getAfterClear.json())).toEqual([]);
  });
});

describe("REST installment write invariants & transactional pay endpoint", () => {
  let store: ReturnType<typeof installInMemoryRestItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    store = installInMemoryRestItemDb();
  });

  it("normalizes installment invariants on POST/PATCH /api/items (both encodings & partial patches), blocks recurrenceRule, and preserves archival", async () => {
    const POST = getItemsPostHandler();
    const InboxPOST = getInboxPostHandler();
    const { PATCH } = getItemByIdHandlers();

    const rejectedRecurrence = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Bad Installment",
        startDate: "2026-03-01T12:00:00.000Z",
        recurrenceRule: "monthly",
        metadata: {
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          paidCount: 1,
        },
      }),
    });
    expect(rejectedRecurrence.status).toBe(400);
    expect(store.items.size).toBe(0);

    const invalidMetrics = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Zero Months",
        metadata: JSON.stringify({ kind: "installment", total: 300, months: 0 }),
      }),
    });
    expect(invalidMetrics.status).toBe(400);

    // Create with JSON-string metadata carrying recurring & out-of-range paidCount
    const createStrRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Camera",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: JSON.stringify({
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          paidCount: 1,
          recurring: "monthly",
        }),
      }),
    });
    expect(createStrRes.status).toBe(200);
    const createdStr = await createStrRes.json();
    const storedCamera = store.items.get(createdStr.id)!;
    expect(storedCamera.status).toBe("active");
    expect(storedCamera.dueDate?.toISOString()).toBe("2026-04-01T12:00:00.000Z");
    expect(storedCamera.recurrenceRule).toBeNull();
    expect("recurring" in JSON.parse(storedCamera.metadata!)).toBe(false);

    // Partial PATCH changing startDate recomputes dueDate from persisted metadata
    const partialStartPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdStr.id}`, "PATCH", {
        startDate: "2026-05-01T12:00:00.000Z",
      }),
      params: { id: createdStr.id },
    });
    expect(partialStartPatch.status).toBe(200);
    expect(store.items.get(createdStr.id)?.dueDate?.toISOString()).toBe("2026-06-01T12:00:00.000Z");

    // Partial PATCH setting recurrenceRule on an installment is rejected
    const badRulePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdStr.id}`, "PATCH", {
        recurrenceRule: "monthly",
      }),
      params: { id: createdStr.id },
    });
    expect(badRulePatch.status).toBe(400);

    // PATCH with overpaid count & recurring strips recurring, clamps paidCount=3, sets done + null dueDate
    const overpaidPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdStr.id}`, "PATCH", {
        metadata: {
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          paidCount: 4,
          recurring: "monthly",
        },
      }),
      params: { id: createdStr.id },
    });
    expect(overpaidPatch.status).toBe(200);
    const doneRow = store.items.get(createdStr.id)!;
    expect(doneRow.status).toBe("done");
    expect(doneRow.dueDate).toBeNull();
    expect(doneRow.recurrenceRule).toBeNull();
    expect(JSON.parse(doneRow.metadata!)).toMatchObject({ paidCount: 3 });
    expect("recurring" in JSON.parse(doneRow.metadata!)).toBe(false);

    // Done installment leaves monthly summary and is never touched by scheduler
    const summary = computeMonthlySummary({
      month: "2026-06",
      transactions: [],
      budgets: [],
      financeItems: [doneRow],
      accounts: [],
    });
    expect(summary.installments).toEqual([]);
    expect(summary.totals.fixedMonthly).toBe(0);

    const sched = await runScheduler(
      mockDb as unknown as PrismaClient,
      new Date("2026-08-01T00:00:00.000Z"),
    );
    expect(sched.summary.financeUpdated).toBe(0);

    // POST overpaid object metadata and /api/inbox both normalize and preserve explicit archival
    const postOverpaid = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Tablet",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          paidCount: 4,
          recurring: "monthly",
        },
      }),
    });
    const postOverpaidBody = await postOverpaid.json();
    expect(store.items.get(postOverpaidBody.id)?.status).toBe("done");
    expect(store.items.get(postOverpaidBody.id)?.dueDate).toBeNull();

    const inboxOverpaid = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        type: "finance",
        title: "Inbox Installment",
        metadata: {
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          paidCount: 4,
          recurring: "monthly",
        },
      }),
    });
    expect(inboxOverpaid.status).toBe(200);
    const inboxBody = await inboxOverpaid.json();
    expect(store.items.get(inboxBody.id)?.status).toBe("done");
    expect("recurring" in JSON.parse(store.items.get(inboxBody.id)!.metadata!)).toBe(false);

    const activeCreate = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Archive Me",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: { kind: "installment", total: 300, months: 3, amount: 100, paidCount: 1 },
      }),
    });
    const activeId = (await activeCreate.json()).id as string;
    const archivePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${activeId}`, "PATCH", {
        status: "archived",
      }),
      params: { id: activeId },
    });
    expect(archivePatch.status).toBe(200);
    expect(store.items.get(activeId)?.status).toBe("archived");

    const renameArchivedPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${activeId}`, "PATCH", {
        title: "Archived Renamed",
      }),
      params: { id: activeId },
    });
    expect(renameArchivedPatch.status).toBe(200);
    expect(store.items.get(activeId)?.status).toBe("archived");
  });

  it("pays installments atomically via POST /api/finance/installments/:id/pay with validation, rollback, and conflict detection", async () => {
    const POST = getItemsPostHandler();
    const PayPOST = getInstallmentPayPostHandler();

    const createRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "MacBook Pro",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 2_000_000,
          months: 2,
          amount: 1_000_000,
          paidCount: 0,
          currency: "VND",
        },
      }),
    });
    const created = await createRes.json();

    // Missing ID -> 404
    const missingRes = await PayPOST({
      request: jsonRequest("http://localhost/api/finance/installments/missing/pay", "POST", {}),
      params: { id: "missing" },
    });
    expect(missingRes.status).toBe(404);

    // Simulated transaction failure rolls back item update
    mockDb.financeTransaction.create.mockRejectedValueOnce(new Error("DB write failed"));
    const rollbackRes = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${created.id}/pay`, "POST", {
        expectedPaidCount: 0,
      }),
      params: { id: created.id },
    });
    expect(rollbackRes.status).toBe(500);
    expect(await rollbackRes.json()).toEqual({ error: "DB write failed" });
    expect(JSON.parse(store.items.get(created.id)!.metadata!).paidCount).toBe(0);
    expect(store.transactions).toHaveLength(0);

    // Valid payment #1 -> updates paidCount=1, dueDate, and logs 1 expense
    const pay1 = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${created.id}/pay`, "POST", {
        expectedPaidCount: 0,
        occurredAt: "2026-03-01T12:00:00.000Z",
      }),
      params: { id: created.id },
    });
    expect(pay1.status).toBe(200);
    const pay1Body = await pay1.json();
    expect(pay1Body.installment.paidCount).toBe(1);
    expect(pay1Body.installment.dueDate).toBe("2026-04-01T12:00:00.000Z");
    expect(store.transactions).toHaveLength(1);

    // Stale expectedPaidCount=0 -> 409 without mutating item or ledger
    const stalePay = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${created.id}/pay`, "POST", {
        expectedPaidCount: 0,
      }),
      params: { id: created.id },
    });
    expect(stalePay.status).toBe(409);
    expect(JSON.parse(store.items.get(created.id)!.metadata!).paidCount).toBe(1);
    expect(store.transactions).toHaveLength(1);

    // Final pay without logging expense -> status="done", dueDate=null; repeat -> 409
    const pay2 = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${created.id}/pay`, "POST", {
        expectedPaidCount: 1,
        logTransaction: false,
      }),
      params: { id: created.id },
    });
    expect(pay2.status).toBe(200);
    expect(store.items.get(created.id)?.status).toBe("done");
    expect(store.items.get(created.id)?.dueDate).toBeNull();
    expect(store.transactions).toHaveLength(1);

    const overPay = await PayPOST({
      request: jsonRequest(
        `http://localhost/api/finance/installments/${created.id}/pay`,
        "POST",
        {},
      ),
      params: { id: created.id },
    });
    expect(overPay.status).toBe(409);

    // Excess Decimal(14,2) amount rejected before item mutation; logTransaction:false still works
    const hugeCreate = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Huge",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 2_000_000_000_000,
          months: 2,
          amount: 1_000_000_000_000,
          paidCount: 0,
          currency: "VND",
        },
      }),
    });
    const hugeId = (await hugeCreate.json()).id as string;
    const rejectedHugePay = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${hugeId}/pay`, "POST", {}),
      params: { id: hugeId },
    });
    expect(rejectedHugePay.status).toBe(400);
    expect(JSON.parse(store.items.get(hugeId)!.metadata!).paidCount).toBe(0);
    expect(store.transactions).toHaveLength(1);

    const hugeUnlogged = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${hugeId}/pay`, "POST", {
        logTransaction: false,
      }),
      params: { id: hugeId },
    });
    expect(hugeUnlogged.status).toBe(200);
    expect(JSON.parse(store.items.get(hugeId)!.metadata!).paidCount).toBe(1);
  });

  it("preserves installment kind, fields, and dates on partial metadata PATCH without kind (object & JSON string)", async () => {
    const POST = getItemsPostHandler();
    const PayPOST = getInstallmentPayPostHandler();
    const { PATCH } = getItemByIdHandlers();

    const createRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Lens",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 300,
          months: 3,
          amount: 100,
          currency: "USD",
          provider: "Home Credit",
          paidCount: 1,
        },
      }),
    });
    expect(createRes.status).toBe(200);
    const createdId = (await createRes.json()).id as string;

    // Partial object metadata PATCH omitting kind, provider, currency, total, months, amount
    const partialObjRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: { paidCount: 2 },
      }),
      params: { id: createdId },
    });
    expect(partialObjRes.status).toBe(200);
    const afterPartialObj = store.items.get(createdId)!;
    expect(afterPartialObj.status).toBe("active");
    expect(afterPartialObj.startDate?.toISOString()).toBe("2026-03-01T12:00:00.000Z");
    expect(afterPartialObj.dueDate?.toISOString()).toBe("2026-05-01T12:00:00.000Z");
    expect(JSON.parse(afterPartialObj.metadata!)).toEqual({
      kind: "installment",
      total: 300,
      months: 3,
      amount: 100,
      currency: "USD",
      provider: "Home Credit",
      paidCount: 2,
    });

    const summaryAfterPatch = computeMonthlySummary({
      month: "2026-05",
      transactions: [],
      budgets: [],
      financeItems: [afterPartialObj],
      accounts: [],
    });
    expect(summaryAfterPatch.installments).toHaveLength(1);
    expect(summaryAfterPatch.installments[0]).toMatchObject({
      id: createdId,
      paidCount: 2,
      remainingCount: 1,
      provider: "Home Credit",
    });

    // Partial JSON-string metadata PATCH omitting kind still preserves installment and strips recurring
    const partialStrRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: JSON.stringify({ paidCount: 1, recurring: "monthly" }),
      }),
      params: { id: createdId },
    });
    expect(partialStrRes.status).toBe(200);
    const afterPartialStr = store.items.get(createdId)!;
    expect(afterPartialStr.dueDate?.toISOString()).toBe("2026-04-01T12:00:00.000Z");
    expect(JSON.parse(afterPartialStr.metadata!)).toEqual({
      kind: "installment",
      total: 300,
      months: 3,
      amount: 100,
      currency: "USD",
      provider: "Home Credit",
      paidCount: 1,
    });

    // Partial metadata PATCH without kind still rejects recurrenceRule and stays payable by ID
    const badPartialRule = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: { paidCount: 2 },
        recurrenceRule: "monthly",
      }),
      params: { id: createdId },
    });
    expect(badPartialRule.status).toBe(400);

    const payById = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${createdId}/pay`, "POST", {
        expectedPaidCount: 1,
      }),
      params: { id: createdId },
    });
    expect(payById.status).toBe(200);
    expect(JSON.parse(store.items.get(createdId)!.metadata!).paidCount).toBe(2);

    // Explicit provider: null clears provider while retaining other installment fields
    const clearProviderRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: { provider: null },
      }),
      params: { id: createdId },
    });
    expect(clearProviderRes.status).toBe(200);
    const afterClearProvider = JSON.parse(store.items.get(createdId)!.metadata!);
    expect("provider" in afterClearProvider).toBe(false);
    expect(afterClearProvider).toMatchObject({ kind: "installment", paidCount: 2 });

    // Explicit kind conversion and explicit metadata clear / type conversion exit installment mode
    const convertToGoal = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: { kind: "goal", target: 500, current: 100 },
      }),
      params: { id: createdId },
    });
    expect(convertToGoal.status).toBe(200);
    expect(JSON.parse(store.items.get(createdId)!.metadata!)).toEqual({
      kind: "goal",
      target: 500,
      current: 100,
    });

    const clearMeta = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${createdId}`, "PATCH", {
        metadata: null,
      }),
      params: { id: createdId },
    });
    expect(clearMeta.status).toBe(200);
    expect(store.items.get(createdId)?.metadata).toBeNull();
  });

  it("does not overwrite concurrent payments on unrelated PATCH and rejects stale state-altering PATCH with 409", async () => {
    const POST = getItemsPostHandler();
    const PayPOST = getInstallmentPayPostHandler();
    const { PATCH } = getItemByIdHandlers();

    const createRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "MacBook",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 2_000_000,
          months: 2,
          amount: 1_000_000,
          paidCount: 0,
          currency: "VND",
        },
      }),
    });
    const instId = (await createRes.json()).id as string;

    const baseFindUnique = mockDb.item.findUnique.getMockImplementation()!;
    let pauseNextFindUnique = false;
    let signalReadDone!: () => void;
    let releasePausedPatch!: () => void;
    let readDonePromise = Promise.resolve();
    let patchGatePromise = Promise.resolve();

    function armNextFindUniqueBarrier() {
      pauseNextFindUnique = true;
      readDonePromise = new Promise<void>((resolve) => {
        signalReadDone = resolve;
      });
      patchGatePromise = new Promise<void>((resolve) => {
        releasePausedPatch = resolve;
      });
    }

    mockDb.item.findUnique.mockImplementation(
      async (args: Parameters<typeof baseFindUnique>[0]) => {
        const result = await baseFindUnique(args);
        if (pauseNextFindUnique && (args as { where?: { id?: string } }).where?.id === instId) {
          pauseNextFindUnique = false;
          signalReadDone();
          await patchGatePromise;
        }
        return result;
      },
    );

    // 1) Interleave title PATCH with payment #1: title update must not undo paidCount=1 or dueDate
    armNextFindUniqueBarrier();
    const titlePatchPromise = PATCH({
      request: jsonRequest(`http://localhost/api/items/${instId}`, "PATCH", {
        title: "MacBook Pro M4",
      }),
      params: { id: instId },
    });
    await readDonePromise;

    const pay1Res = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${instId}/pay`, "POST", {
        occurredAt: "2026-03-01T12:00:00.000Z",
      }),
      params: { id: instId },
    });
    expect(pay1Res.status).toBe(200);

    releasePausedPatch();
    const titlePatchRes = await titlePatchPromise;
    expect(titlePatchRes.status).toBe(200);

    const afterTitleInterleave = store.items.get(instId)!;
    expect(afterTitleInterleave.title).toBe("MacBook Pro M4");
    expect(afterTitleInterleave.status).toBe("active");
    expect(afterTitleInterleave.dueDate?.toISOString()).toBe("2026-04-01T12:00:00.000Z");
    expect(JSON.parse(afterTitleInterleave.metadata!).paidCount).toBe(1);
    expect(store.transactions).toHaveLength(1);

    // Next payment finishes period 2 rather than re-charging period 1
    const pay2Res = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${instId}/pay`, "POST", {
        occurredAt: "2026-04-01T12:00:00.000Z",
      }),
      params: { id: instId },
    });
    expect(pay2Res.status).toBe(200);
    expect(store.items.get(instId)?.status).toBe("done");
    expect(store.items.get(instId)?.dueDate).toBeNull();
    expect(JSON.parse(store.items.get(instId)!.metadata!).paidCount).toBe(2);
    expect(store.transactions).toHaveLength(2);
    expect(store.transactions[1]?.note).toBe("MacBook Pro M4");

    // 2) Interleave state-altering PATCH with payment on a fresh installment -> stale PATCH rejects 409
    const create2Res = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "iPad",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 2_000_000,
          months: 2,
          amount: 1_000_000,
          paidCount: 0,
          currency: "VND",
          provider: "OldBank",
        },
      }),
    });
    const inst2Id = (await create2Res.json()).id as string;

    pauseNextFindUnique = true;
    readDonePromise = new Promise<void>((resolve) => {
      signalReadDone = resolve;
    });
    patchGatePromise = new Promise<void>((resolve) => {
      releasePausedPatch = resolve;
    });
    mockDb.item.findUnique.mockImplementation(
      async (args: Parameters<typeof baseFindUnique>[0]) => {
        const result = await baseFindUnique(args);
        if (pauseNextFindUnique && (args as { where?: { id?: string } }).where?.id === inst2Id) {
          pauseNextFindUnique = false;
          signalReadDone();
          await patchGatePromise;
        }
        return result;
      },
    );

    const statePatchPromise = PATCH({
      request: jsonRequest(`http://localhost/api/items/${inst2Id}`, "PATCH", {
        metadata: { provider: "NewBank" },
      }),
      params: { id: inst2Id },
    });
    await readDonePromise;

    const inst2PayRes = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${inst2Id}/pay`, "POST", {
        occurredAt: "2026-03-01T12:00:00.000Z",
      }),
      params: { id: inst2Id },
    });
    expect(inst2PayRes.status).toBe(200);

    releasePausedPatch();
    const statePatchRes = await statePatchPromise;
    expect(statePatchRes.status).toBe(409);

    const afterRejectedPatch = store.items.get(inst2Id)!;
    expect(afterRejectedPatch.dueDate?.toISOString()).toBe("2026-04-01T12:00:00.000Z");
    expect(JSON.parse(afterRejectedPatch.metadata!)).toMatchObject({
      paidCount: 1,
      provider: "OldBank",
    });
    expect(store.transactions.filter((t) => t.note === "iPad")).toHaveLength(1);
  });

  it("enforces Decimal(14,2) precision on Item routes and blocks stored nonconforming amounts on logged pay", async () => {
    const POST = getItemsPostHandler();
    const InboxPOST = getInboxPostHandler();
    const PayPOST = getInstallmentPayPostHandler();
    const { PATCH } = getItemByIdHandlers();

    // Create & inbox reject > 2 decimal places (object & JSON string)
    const badPostObj = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Bad USD",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 30,
          months: 3,
          amount: 10.125,
          currency: "USD",
        },
      }),
    });
    expect(badPostObj.status).toBe(400);

    const badPostStr = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Bad USD Str",
        metadata: JSON.stringify({
          kind: "installment",
          total: 30,
          months: 3,
          amount: 0.001,
          currency: "USD",
        }),
      }),
    });
    expect(badPostStr.status).toBe(400);

    const badInbox = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        type: "finance",
        title: "Bad Inbox USD",
        metadata: {
          kind: "installment",
          total: 30,
          months: 3,
          amount: 10.125,
          currency: "USD",
        },
      }),
    });
    expect(badInbox.status).toBe(400);

    // Valid 2-decimal USD installment succeeds and logged expense equals monthlyAmount
    const validCreate = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "finance",
        title: "Good USD",
        startDate: "2026-03-01T12:00:00.000Z",
        metadata: {
          kind: "installment",
          total: 30.36,
          months: 3,
          amount: 10.12,
          currency: "USD",
          paidCount: 0,
        },
      }),
    });
    expect(validCreate.status).toBe(200);
    const validId = (await validCreate.json()).id as string;

    const badPatchObj = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${validId}`, "PATCH", {
        metadata: { amount: 10.125 },
      }),
      params: { id: validId },
    });
    expect(badPatchObj.status).toBe(400);

    const badPatchStr = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${validId}`, "PATCH", {
        metadata: JSON.stringify({ kind: "installment", amount: 10.125 }),
      }),
      params: { id: validId },
    });
    expect(badPatchStr.status).toBe(400);

    const validPay = await PayPOST({
      request: jsonRequest(`http://localhost/api/finance/installments/${validId}/pay`, "POST", {}),
      params: { id: validId },
    });
    expect(validPay.status).toBe(200);
    const validPayBody = await validPay.json();
    expect(validPayBody.installment.monthlyAmount).toBe(10.12);
    expect(store.transactions[0]?.amount).toBe(10.12);

    // Already-stored nonconforming 3-decimal amount refuses logged pay before mutation, allows unlogged, and pays once normalized
    await mockDb.item.create({
      data: {
        id: "legacy-nonconforming",
        type: "finance",
        title: "Legacy Precision",
        status: "active",
        startDate: new Date("2026-03-01T12:00:00.000Z"),
        dueDate: new Date("2026-03-01T12:00:00.000Z"),
        metadata: JSON.stringify({
          kind: "installment",
          total: 30.375,
          months: 3,
          amount: 10.125,
          currency: "USD",
          paidCount: 0,
        }),
      },
    });

    const blockedLoggedPay = await PayPOST({
      request: jsonRequest(
        "http://localhost/api/finance/installments/legacy-nonconforming/pay",
        "POST",
        {},
      ),
      params: { id: "legacy-nonconforming" },
    });
    expect(blockedLoggedPay.status).toBe(400);
    expect(JSON.parse(store.items.get("legacy-nonconforming")!.metadata!).paidCount).toBe(0);
    expect(store.items.get("legacy-nonconforming")?.dueDate?.toISOString()).toBe(
      "2026-03-01T12:00:00.000Z",
    );
    expect(store.transactions).toHaveLength(1);

    const unloggedPay = await PayPOST({
      request: jsonRequest(
        "http://localhost/api/finance/installments/legacy-nonconforming/pay",
        "POST",
        { logTransaction: false },
      ),
      params: { id: "legacy-nonconforming" },
    });
    expect(unloggedPay.status).toBe(200);
    expect(JSON.parse(store.items.get("legacy-nonconforming")!.metadata!).paidCount).toBe(1);

    const fixPatch = await PATCH({
      request: jsonRequest("http://localhost/api/items/legacy-nonconforming", "PATCH", {
        metadata: { amount: 10.13 },
      }),
      params: { id: "legacy-nonconforming" },
    });
    expect(fixPatch.status).toBe(200);

    const fixedLoggedPay = await PayPOST({
      request: jsonRequest(
        "http://localhost/api/finance/installments/legacy-nonconforming/pay",
        "POST",
        {},
      ),
      params: { id: "legacy-nonconforming" },
    });
    expect(fixedLoggedPay.status).toBe(200);
    const fixedPayBody = await fixedLoggedPay.json();
    expect(fixedPayBody.installment.monthlyAmount).toBe(10.13);
    expect(store.transactions).toHaveLength(2);
    expect(store.transactions[1]?.amount).toBe(10.13);
  });
});

describe("REST /api/items & /api/inbox commitment and obligation invariants", () => {
  let store: ReturnType<typeof installInMemoryRestItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    store = installInMemoryRestItemDb();
  });

  it("defaults /api/inbox to commitment=idea + status=inbox and preserves explicit commitment with inbox status", async () => {
    const InboxPOST = getInboxPostHandler();

    const defaultRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Someday learn Rust",
      }),
    });
    expect(defaultRes.status).toBe(200);
    const defaultBody = await defaultRes.json();
    expect(defaultBody).toMatchObject({
      type: "note",
      status: "inbox",
      commitment: "idea",
      hardDeadline: false,
      promisedTo: null,
    });

    const explicitCommitRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Call dentist",
        type: "task",
        commitment: "commit",
      }),
    });
    expect(explicitCommitRes.status).toBe(200);
    const explicitBody = await explicitCommitRes.json();
    expect(explicitBody).toMatchObject({
      type: "task",
      status: "inbox",
      commitment: "commit",
      hardDeadline: false,
      promisedTo: null,
    });
  });

  it("defaults /api/items POST to commitment=commit and enforces the obligation invariant on POST and partial PATCH", async () => {
    const POST = getItemsPostHandler();
    const { PATCH } = getItemByIdHandlers();

    const defaultItemRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "task",
        title: "Editor deliberate task",
      }),
    });
    expect(defaultItemRes.status).toBe(200);
    const defaultItem = await defaultItemRes.json();
    expect(defaultItem).toMatchObject({
      commitment: "commit",
      hardDeadline: false,
      promisedTo: null,
    });

    const ideaObligationRes = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "idea",
        title: "Idea with stray obligation",
        commitment: "idea",
        hardDeadline: true,
        promisedTo: "Minh",
      }),
    });
    expect(ideaObligationRes.status).toBe(200);
    const ideaItem = await ideaObligationRes.json();
    expect(ideaItem).toMatchObject({
      commitment: "idea",
      hardDeadline: false,
      promisedTo: null,
    });

    // Adding obligations to an existing idea via PATCH strips them away
    const patchIdeaObligation = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${ideaItem.id}`, "PATCH", {
        hardDeadline: true,
        promisedTo: "Minh",
      }),
      params: { id: ideaItem.id },
    });
    expect(patchIdeaObligation.status).toBe(200);
    expect(await patchIdeaObligation.json()).toMatchObject({
      commitment: "idea",
      hardDeadline: false,
      promisedTo: null,
    });

    // Promoting idea -> commit with obligations keeps them
    const promotePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${ideaItem.id}`, "PATCH", {
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "  Lan  ",
      }),
      params: { id: ideaItem.id },
    });
    expect(promotePatch.status).toBe(200);
    expect(await promotePatch.json()).toMatchObject({
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    // Unrelated partial PATCH on existing commit item preserves obligations (both fast & status-changing paths)
    const titlePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${ideaItem.id}`, "PATCH", {
        title: "Promoted promised task",
      }),
      params: { id: ideaItem.id },
    });
    expect(titlePatch.status).toBe(200);
    expect(await titlePatch.json()).toMatchObject({
      title: "Promoted promised task",
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    const statusPatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${ideaItem.id}`, "PATCH", {
        status: "active",
      }),
      params: { id: ideaItem.id },
    });
    expect(statusPatch.status).toBe(200);
    expect(await statusPatch.json()).toMatchObject({
      status: "active",
      commitment: "commit",
      hardDeadline: true,
      promisedTo: "Lan",
    });

    // Demoting commit -> want via PATCH clears hardDeadline and promisedTo
    const demotePatch = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${ideaItem.id}`, "PATCH", {
        commitment: "want",
      }),
      params: { id: ideaItem.id },
    });
    expect(demotePatch.status).toBe(200);
    const demoted = await demotePatch.json();
    expect(demoted).toMatchObject({
      commitment: "want",
      hardDeadline: false,
      promisedTo: null,
    });
    expect(store.items.get(ideaItem.id)).toMatchObject({
      commitment: "want",
      hardDeadline: false,
      promisedTo: null,
    });
  });

  it("promotes inbox idea to commit when PATCH activates status without explicit commitment", async () => {
    const InboxPOST = getInboxPostHandler();
    const { PATCH } = getItemByIdHandlers();

    const ideaRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Review contract",
        type: "task",
      }),
    });
    expect(ideaRes.status).toBe(200);
    const idea = await ideaRes.json();
    expect(idea).toMatchObject({ status: "inbox", commitment: "idea" });

    const activateRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${idea.id}`, "PATCH", {
        status: "active",
      }),
      params: { id: idea.id },
    });
    expect(activateRes.status).toBe(200);
    expect(await activateRes.json()).toMatchObject({
      status: "active",
      commitment: "commit",
    });
    expect(store.items.get(idea.id)).toMatchObject({
      status: "active",
      commitment: "commit",
    });

    const keepIdeaRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Keep as idea",
        type: "task",
      }),
    });
    const keepIdea = await keepIdeaRes.json();
    const explicitIdeaActivateRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${keepIdea.id}`, "PATCH", {
        status: "active",
        commitment: "idea",
      }),
      params: { id: keepIdea.id },
    });
    expect(explicitIdeaActivateRes.status).toBe(200);
    expect(await explicitIdeaActivateRes.json()).toMatchObject({
      status: "active",
      commitment: "idea",
    });
    expect(store.items.get(keepIdea.id)).toMatchObject({
      status: "active",
      commitment: "idea",
    });

    const wantRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Active want",
        type: "task",
        commitment: "want",
      }),
    });
    const want = await wantRes.json();
    const activateWantRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${want.id}`, "PATCH", {
        status: "active",
      }),
      params: { id: want.id },
    });
    expect(activateWantRes.status).toBe(200);
    expect(await activateWantRes.json()).toMatchObject({
      status: "active",
      commitment: "want",
    });

    const scheduledRes = await InboxPOST({
      request: jsonRequest("http://localhost/api/inbox", "POST", {
        title: "Scheduled item",
        type: "task",
        commitment: "scheduled",
      }),
    });
    const scheduled = await scheduledRes.json();
    const activateScheduledRes = await PATCH({
      request: jsonRequest(`http://localhost/api/items/${scheduled.id}`, "PATCH", {
        status: "active",
      }),
      params: { id: scheduled.id },
    });
    expect(activateScheduledRes.status).toBe(200);
    expect(await activateScheduledRes.json()).toMatchObject({
      status: "active",
      commitment: "scheduled",
    });
  });
});

describe("REST /api/items habit metadata", () => {
  let store: ReturnType<typeof installInMemoryRestItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    store = installInMemoryRestItemDb();
  });

  it("normalizes minLabel on object and JSON-string writes and keeps stored legacy keys", async () => {
    const POST = getItemsPostHandler();
    const { PATCH } = getItemByIdHandlers();
    const stored = (id: string) => JSON.parse(store.items.get(id)?.metadata ?? "null");
    const patch = (id: string, metadata: unknown) =>
      PATCH({
        request: jsonRequest(`http://localhost/api/items/${id}`, "PATCH", { metadata }),
        params: { id },
      });

    const created = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "habit",
        title: "Read",
        metadata: JSON.stringify({ cadence: "daily", streak: 4, minLabel: "  " }),
      }),
    });
    expect(created.status).toBe(200);
    const id = (await created.json()).id as string;
    expect(stored(id)).toEqual({ cadence: "daily", streak: 4 });

    // Editor replacement object: legacy key stays, label is trimmed, then cleared.
    expect((await patch(id, { cadence: "daily", minLabel: "  1 page " })).status).toBe(200);
    expect(stored(id)).toEqual({ cadence: "daily", minLabel: "1 page", streak: 4 });
    expect((await patch(id, { cadence: "daily", minLabel: "" })).status).toBe(200);
    expect(stored(id)).toEqual({ cadence: "daily", streak: 4 });

    const max = "x".repeat(120);
    expect((await patch(id, JSON.stringify({ cadence: "daily", minLabel: max }))).status).toBe(200);
    expect(stored(id)).toEqual({ cadence: "daily", minLabel: max, streak: 4 });
    expect((await patch(id, JSON.stringify({ minLabel: `${max}x` }))).status).toBe(400);
    expect((await patch(id, { minLabel: `${max}x` })).status).toBe(400);
    expect(stored(id)).toEqual({ cadence: "daily", minLabel: max, streak: 4 });

    const tooLong = await POST({
      request: jsonRequest("http://localhost/api/items", "POST", {
        type: "habit",
        title: "Run",
        metadata: JSON.stringify({ minLabel: `${max}x` }),
      }),
    });
    expect(tooLong.status).toBe(400);
  });
});

describe("REST goal drop/restore keeps everything but status", () => {
  let store: ReturnType<typeof installInMemoryRestItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue({
      userId: "user-1",
      twoFactorVerified: true,
      via: "session",
    });
    store = installInMemoryRestItemDb();
  });

  // Same payload shape GoalDropAction sends. The mock db has no link or log models, so a
  // PATCH that touched links or logs would throw.
  it("restores an idea goal and drops a completed goal without changing commitment or completedAt", async () => {
    const POST = getItemsPostHandler();
    const { PATCH } = getItemByIdHandlers();
    const completedAt = "2026-11-01T08:00:00.000Z";
    const create = async (body: Record<string, unknown>) =>
      (
        await (
          await POST({ request: jsonRequest("http://localhost/api/items", "POST", body) })
        ).json()
      ).id as string;
    const setStatus = async (id: string, status: string) => {
      const before = store.items.get(id)!;
      const res = await PATCH({
        request: jsonRequest(`http://localhost/api/items/${id}`, "PATCH", {
          status,
          commitment: before.commitment,
          completedAt: before.completedAt?.toISOString() ?? null,
        }),
        params: { id },
      });
      expect(res.status).toBe(200);
      return { before: { ...before }, after: store.items.get(id)! };
    };
    const unchanged = (before: StoredItem) => ({
      title: before.title,
      metadata: before.metadata,
      commitment: before.commitment,
      completedAt: before.completedAt,
    });

    const ideaId = await create({
      type: "goal",
      title: "Chạy marathon",
      status: "archived",
      commitment: "idea",
      metadata: { category: "health" },
    });
    const restored = await setStatus(ideaId, "active");
    expect(restored.after).toMatchObject({ status: "active", ...unchanged(restored.before) });
    expect(restored.after.commitment).toBe("idea");

    const doneId = await create({
      type: "goal",
      title: "Học piano",
      status: "active",
      completedAt,
      metadata: { category: "skill" },
    });
    const dropped = await setStatus(doneId, "archived");
    expect(dropped.after).toMatchObject({ status: "archived", ...unchanged(dropped.before) });
    expect(dropped.after.completedAt?.toISOString()).toBe(completedAt);
  });
});
