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
        dueDate?: Date | null;
      };
      data: Partial<Omit<StoredItem, "tags">>;
    }) => {
      let count = 0;
      for (const [id, existing] of items.entries()) {
        if (where.id !== undefined && existing.id !== where.id) continue;
        if (where.type !== undefined && existing.type !== where.type) continue;
        if (where.status !== undefined && existing.status !== where.status) continue;
        if (where.metadata !== undefined && existing.metadata !== where.metadata) continue;
        if (where.dueDate !== undefined) {
          const existingMs = existing.dueDate ? existing.dueDate.getTime() : null;
          const expectedMs = where.dueDate ? where.dueDate.getTime() : null;
          if (existingMs !== expectedMs) continue;
        }
        items.set(id, {
          ...existing,
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
          ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
          updatedAt: new Date(existing.updatedAt.getTime() + 1000),
        });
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
    const itemSnapshot = new Map<string, StoredItem>();
    for (const [k, v] of items.entries()) {
      itemSnapshot.set(k, {
        ...v,
        tags: [...v.tags],
        startDate: v.startDate ? new Date(v.startDate.getTime()) : null,
        dueDate: v.dueDate ? new Date(v.dueDate.getTime()) : null,
        scheduledAt: v.scheduledAt ? new Date(v.scheduledAt.getTime()) : null,
        completedAt: v.completedAt ? new Date(v.completedAt.getTime()) : null,
        timeBlockStart: v.timeBlockStart ? new Date(v.timeBlockStart.getTime()) : null,
        timeBlockEnd: v.timeBlockEnd ? new Date(v.timeBlockEnd.getTime()) : null,
        createdAt: new Date(v.createdAt.getTime()),
        updatedAt: new Date(v.updatedAt.getTime()),
      });
    }
    const txLen = transactions.length;
    try {
      return await fn(mockDb);
    } catch (err) {
      items.clear();
      for (const [k, v] of itemSnapshot.entries()) items.set(k, v);
      transactions.length = txLen;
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
});
