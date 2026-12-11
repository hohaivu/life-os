import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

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

const { mockDb, mockRequireAuth } = vi.hoisted(() => ({
  mockDb: {
    item: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
  mockRequireAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", () => ({
  requireAuth: mockRequireAuth,
}));

import { Route as ItemByIdRoute } from "@/routes/api/items/$id/index";
import { Route as ItemsRoute } from "@/routes/api/items/index";

function getItemsPostHandler() {
  const server = ItemsRoute.options.server as { handlers?: RouteServerHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("ItemsRoute POST handler is missing");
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
  let seq = 0;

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
    async ({ where, include }: { where: { id: string }; include?: ItemIncludeSpec }) => {
      const found = items.get(where.id);
      return found ? serializeWithInclude(found, include) : null;
    },
  );

  mockDb.item.update.mockImplementation(
    async ({
      where,
      data,
      include,
    }: {
      where: { id: string };
      data: Partial<Omit<StoredItem, "tags">> & { tags?: NestedTagMutation };
      include?: ItemIncludeSpec;
    }) => {
      const existing = items.get(where.id);
      if (!existing) throw new Error(`Item not found: ${where.id}`);
      const nextTags = applyTagsMutation(existing.tags, data.tags);
      const updated: StoredItem = {
        ...existing,
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.content !== undefined ? { content: data.content } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
        ...(data.metadata !== undefined ? { metadata: data.metadata } : {}),
        tags: nextTags,
        updatedAt: new Date(existing.updatedAt.getTime() + 1000),
      };
      items.set(updated.id, updated);
      return serializeWithInclude(updated, include);
    },
  );

  return { items };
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
