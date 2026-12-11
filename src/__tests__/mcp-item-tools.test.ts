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
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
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

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    domain: {
      findUnique: vi.fn(),
    },
    item: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

import { buildItemTools } from "@/lib/ai/item-tools";

function installInMemoryItemDb() {
  const items = new Map<string, StoredItem>();
  let seq = 0;

  const domains: Record<string, { id: string; key: string; name: string }> = {
    life: { id: "dom-life", key: "life", name: "Cuộc sống" },
    work: { id: "dom-work", key: "work", name: "Công việc" },
    growth: { id: "dom-growth", key: "growth", name: "Phát triển bản thân" },
    finance: { id: "dom-finance", key: "finance", name: "Tài chính" },
  };

  const projects: Record<string, { id: string; name: string }> = {
    "proj-1": { id: "proj-1", name: "Q4 Launch" },
  };

  function resolveDomain(domainId: string | null) {
    if (!domainId) return null;
    return Object.values(domains).find((d) => d.id === domainId) ?? null;
  }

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
    if (include?.domain) {
      const dom = resolveDomain(item.domainId);
      out.domain = dom ? { key: dom.key, name: dom.name } : null;
    }
    if (include?.project) {
      out.project = item.projectId ? (projects[item.projectId] ?? null) : null;
    }
    if (include?.tags) {
      out.tags = item.tags.map((name) => ({ tag: { name } }));
    }
    return out;
  }

  mockDb.domain.findUnique.mockImplementation(async ({ where }: { where: { key?: string } }) => {
    const dom = where.key ? domains[where.key] : undefined;
    return dom ? { id: dom.id } : null;
  });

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
        startDate: data.startDate ?? null,
        dueDate: data.dueDate ?? null,
        completedAt: data.completedAt ?? null,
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

  mockDb.item.findMany.mockImplementation(
    async ({
      where,
      include,
    }: {
      where?: {
        type?: string;
        status?: string | { not?: string };
        title?: { contains?: string };
      };
      include?: ItemIncludeSpec;
    }) => {
      const result: StoredItem[] = [];
      for (const item of items.values()) {
        if (where?.type && item.type !== where.type) continue;
        if (typeof where?.status === "string" && item.status !== where.status) continue;
        if (
          where?.status &&
          typeof where.status === "object" &&
          where.status.not &&
          item.status === where.status.not
        ) {
          continue;
        }
        if (
          where?.title?.contains &&
          !item.title.toLowerCase().includes(where.title.contains.toLowerCase())
        ) {
          continue;
        }
        result.push(item);
      }
      result.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return result.map((item) => serializeWithInclude(item, include));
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
      if (!existing) {
        throw new Error(`Item not found: ${where.id}`);
      }
      const nextTags = applyTagsMutation(existing.tags, data.tags);
      const updated: StoredItem = {
        ...existing,
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.content !== undefined ? { content: data.content } : {}),
        ...(data.domainId !== undefined ? { domainId: data.domainId } : {}),
        ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.priority !== undefined ? { priority: data.priority } : {}),
        ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
        ...(data.dueDate !== undefined ? { dueDate: data.dueDate } : {}),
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

type ManageItemArgs = Parameters<
  NonNullable<ReturnType<typeof buildItemTools>["manageItem"]["execute"]>
>[0];

async function runManageItem(args: ManageItemArgs) {
  const tools = buildItemTools({ timezone: "Asia/Ho_Chi_Minh" });
  const execute = tools.manageItem.execute;
  if (!execute) {
    throw new Error("manageItem execute handler is missing");
  }
  return execute(args, { toolCallId: "t", messages: [], context: {} });
}

async function runItemAction(args: ManageItemArgs) {
  const result = await runManageItem(args);
  if (!("item" in result) || !result.item) {
    throw new Error("Expected item in manageItem result");
  }
  return { action: result.action, item: result.item };
}

describe("manageItem tool", () => {
  let store: ReturnType<typeof installInMemoryItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    store = installInMemoryItemDb();
  });

  it("round-trips create and get across goal, milestone, note, idea, and bookmark", async () => {
    const cases: Array<{
      type: ManageItemArgs["type"];
      title: string;
      content: string;
      domainKey?: ManageItemArgs["domainKey"];
      projectId?: string;
      priority?: number;
      dueDate?: string;
      startDate?: string;
      tags?: string[];
      metadata?: ManageItemArgs["metadata"];
      expectedTags: string[];
      expectedDomain: string | null;
      expectedProject: { id: string; name: string } | null;
    }> = [
      {
        type: "goal",
        title: "Ship Work Milestone Engine",
        content: "Track Q4 key deliverables cleanly",
        domainKey: "work",
        projectId: "proj-1",
        priority: 3,
        dueDate: "2026-12-31T00:00:00.000Z",
        startDate: "2026-12-01T00:00:00.000Z",
        tags: ["Q4", "Focus", "q4"],
        metadata: { measure: "100% specs shipped" },
        expectedTags: ["q4", "focus"],
        expectedDomain: "work",
        expectedProject: { id: "proj-1", name: "Q4 Launch" },
      },
      {
        type: "milestone",
        title: "API Freeze",
        content: "Freeze v1 endpoints",
        domainKey: "work",
        projectId: "proj-1",
        priority: 2,
        dueDate: "2026-12-20T00:00:00.000Z",
        startDate: "2026-12-12T00:00:00.000Z",
        tags: ["Backend"],
        expectedTags: ["backend"],
        expectedDomain: "work",
        expectedProject: { id: "proj-1", name: "Q4 Launch" },
      },
      {
        type: "note",
        title: "Architecture decision",
        content: "Keep item metadata JSON flexible",
        tags: ["Architecture", "Notes"],
        expectedTags: ["architecture", "notes"],
        expectedDomain: null,
        expectedProject: null,
      },
      {
        type: "idea",
        title: "Weekly digest voice memo",
        content: "Summarize top wins every Sunday evening",
        domainKey: "growth",
        tags: ["Automation"],
        expectedTags: ["automation"],
        expectedDomain: "growth",
        expectedProject: null,
      },
      {
        type: "bookmark",
        title: "Designing Data-Intensive Applications",
        content: "Chapters 5-9 on distributed consensus",
        domainKey: "growth",
        priority: 2,
        tags: ["Systems"],
        metadata: {
          author: "Martin Kleppmann",
          medium: "book",
          status: "reading",
          rating: 5,
          currentPage: 180,
          totalPages: 616,
          url: "https://dataintensive.net",
        },
        expectedTags: ["systems"],
        expectedDomain: "growth",
        expectedProject: null,
      },
    ];

    for (const tc of cases) {
      const created = await runItemAction({
        action: "create",
        type: tc.type,
        title: tc.title,
        content: tc.content,
        ...(tc.domainKey ? { domainKey: tc.domainKey } : {}),
        ...(tc.projectId ? { projectId: tc.projectId } : {}),
        ...(tc.priority !== undefined ? { priority: tc.priority } : {}),
        ...(tc.dueDate ? { dueDate: tc.dueDate } : {}),
        ...(tc.startDate ? { startDate: tc.startDate } : {}),
        ...(tc.tags ? { tags: tc.tags } : {}),
        ...(tc.metadata ? { metadata: tc.metadata } : {}),
      });

      const fetched = await runItemAction({
        action: "get",
        type: tc.type,
        itemId: created.item.id,
      });

      expect(fetched).toMatchObject({
        action: "get",
        item: {
          id: created.item.id,
          type: tc.type,
          title: tc.title,
          status: "active",
          content: tc.content,
          domain: tc.expectedDomain,
          project: tc.expectedProject,
          priority: tc.priority ?? 1,
          dueDate: tc.dueDate ?? null,
          startDate: tc.startDate ?? null,
          tags: tc.expectedTags,
          metadata: tc.metadata ?? null,
        },
      });
    }
  });

  it("handles milestone complete and completedAt lifecycle transitions", async () => {
    const created = await runItemAction({
      action: "create",
      type: "milestone",
      title: "Launch Beta",
      domainKey: "work",
    });
    expect(created.item.completedAt).toBeNull();

    const completed = await runItemAction({
      action: "complete",
      type: "milestone",
      itemId: created.item.id,
    });
    expect(completed.action).toBe("complete");
    expect(completed.item.status).toBe("done");
    expect(completed.item.completedAt).toEqual(expect.any(String));
    const firstCompletedAt = completed.item.completedAt;

    // Repeated done keeps the original completedAt timestamp
    const repeatedDone = await runItemAction({
      action: "update",
      type: "milestone",
      itemId: created.item.id,
      status: "done",
      newTitle: "Launch Beta v1",
    });
    expect(repeatedDone.item.completedAt).toBe(firstCompletedAt);
    expect(repeatedDone.item.title).toBe("Launch Beta v1");

    // Archiving leaves completedAt unchanged
    const archivedWhileDone = await runItemAction({
      action: "update",
      type: "milestone",
      itemId: created.item.id,
      status: "archived",
    });
    expect(archivedWhileDone.item.status).toBe("archived");
    expect(archivedWhileDone.item.completedAt).toBe(firstCompletedAt);

    // Restoring to active/inbox/snoozed clears completedAt
    for (const resetStatus of ["active", "inbox", "snoozed"] as const) {
      await runItemAction({
        action: "complete",
        type: "milestone",
        itemId: created.item.id,
      });
      const reset = await runItemAction({
        action: "update",
        type: "milestone",
        itemId: created.item.id,
        status: resetStatus,
      });
      expect(reset.item.status).toBe(resetStatus);
      expect(reset.item.completedAt).toBeNull();
    }
  });

  it("rejects complete on goal, note, idea, and bookmark without writing", async () => {
    for (const type of ["goal", "note", "idea", "bookmark"] as const) {
      const created = await runItemAction({
        action: "create",
        type,
        title: `Sample ${type}`,
      });

      vi.clearAllMocks();
      await expect(
        runManageItem({
          action: "complete",
          type,
          itemId: created.item.id,
        }),
      ).rejects.toThrow(`${type} items are not completable`);
      expect(mockDb.item.update).not.toHaveBeenCalled();
      expect(mockDb.item.create).not.toHaveBeenCalled();
    }
  });

  it("merges partial bookmark metadata updates without losing existing keys", async () => {
    const created = await runItemAction({
      action: "create",
      type: "bookmark",
      title: "The Pragmatic Programmer",
      domainKey: "growth",
      metadata: {
        author: "David Thomas & Andrew Hunt",
        medium: "book",
        status: "reading",
        rating: 4,
        currentPage: 120,
        totalPages: 352,
        url: "https://pragprog.com",
      },
    });

    const updated = await runItemAction({
      action: "update",
      type: "bookmark",
      itemId: created.item.id,
      metadata: { status: "finished", currentPage: 352 },
    });

    expect(updated.item.metadata).toEqual({
      author: "David Thomas & Andrew Hunt",
      medium: "book",
      status: "finished",
      rating: 4,
      currentPage: 352,
      totalPages: 352,
      url: "https://pragprog.com",
    });
  });

  it("rejects invalid metadata keys for a type before any db write", async () => {
    await expect(
      runManageItem({
        action: "create",
        type: "bookmark",
        title: "Invalid bookmark metadata",
        metadata: { measure: "not valid on bookmark" },
      }),
    ).rejects.toThrow("metadata.measure is not valid for bookmark");
    expect(mockDb.item.create).not.toHaveBeenCalled();

    const bookmark = await runItemAction({
      action: "create",
      type: "bookmark",
      title: "Valid bookmark",
      metadata: { author: "Someone" },
    });

    vi.clearAllMocks();
    await expect(
      runManageItem({
        action: "update",
        type: "bookmark",
        itemId: bookmark.item.id,
        metadata: { measure: "still invalid" },
      }),
    ).rejects.toThrow("metadata.measure is not valid for bookmark");
    expect(mockDb.item.update).not.toHaveBeenCalled();

    await expect(
      runManageItem({
        action: "create",
        type: "goal",
        title: "Goal with url",
        metadata: { url: "https://example.com" },
      }),
    ).rejects.toThrow("metadata.url is not valid for goal");
    expect(mockDb.item.update).not.toHaveBeenCalled();
  });

  it("soft-archives items (never hard-deletes) and allows get + restore", async () => {
    const created = await runItemAction({
      action: "create",
      type: "note",
      title: "Scratchpad",
      content: "Keep around for reference",
    });

    const archived = await runManageItem({
      action: "archive",
      type: "note",
      itemId: created.item.id,
    });
    expect(archived).toEqual({
      action: "archive",
      archived: true,
      itemId: created.item.id,
      title: "Scratchpad",
    });
    expect(mockDb.item.delete).not.toHaveBeenCalled();

    const fetched = await runItemAction({
      action: "get",
      type: "note",
      itemId: created.item.id,
    });
    expect(fetched).toMatchObject({
      action: "get",
      item: { id: created.item.id, status: "archived" },
    });

    const restored = await runItemAction({
      action: "update",
      type: "note",
      itemId: created.item.id,
      status: "active",
    });
    expect(restored).toMatchObject({
      action: "update",
      item: { id: created.item.id, status: "active" },
    });
  });

  it("guards every action against mismatched item types without writing", async () => {
    await mockDb.item.create({
      data: {
        id: "task-1",
        type: "task",
        title: "Regular task",
        status: "active",
      },
    });
    const note = await runItemAction({
      action: "create",
      type: "note",
      title: "A note",
    });

    vi.clearAllMocks();

    await expect(runManageItem({ action: "get", type: "goal", itemId: "task-1" })).rejects.toThrow(
      "goal item not found.",
    );
    await expect(
      runManageItem({ action: "update", type: "goal", itemId: "task-1", title: "Hijack" }),
    ).rejects.toThrow("goal item not found.");
    await expect(
      runManageItem({ action: "complete", type: "milestone", itemId: note.item.id }),
    ).rejects.toThrow("milestone item not found.");
    await expect(
      runManageItem({ action: "archive", type: "idea", itemId: "task-1" }),
    ).rejects.toThrow("idea item not found.");

    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.item.create).not.toHaveBeenCalled();
    expect(mockDb.item.delete).not.toHaveBeenCalled();
    expect(store.items.get("task-1")?.title).toBe("Regular task");
  });

  it("normalizes, deduplicates, idempotently replaces, and clears tags", async () => {
    const created = await runItemAction({
      action: "create",
      type: "idea",
      title: "Tag normalization test",
      tags: [" Alpha ", "alpha", "BETA", "  "],
    });
    expect(created.item.tags).toEqual(["alpha", "beta"]);

    const normalizedUpdate = await runItemAction({
      action: "update",
      type: "idea",
      itemId: created.item.id,
      tags: ["A", "a", " "],
    });
    expect(normalizedUpdate.item.tags).toEqual(["a"]);

    const repeatSameTags = await runItemAction({
      action: "update",
      type: "idea",
      itemId: created.item.id,
      tags: ["A", "a", " "],
    });
    expect(repeatSameTags.item.tags).toEqual(["a"]);

    const cleared = await runItemAction({
      action: "update",
      type: "idea",
      itemId: created.item.id,
      tags: [],
    });
    expect(cleared.item.tags).toEqual([]);
  });

  it("supports case-insensitive title lookup and renames via title or newTitle", async () => {
    const created = await runItemAction({
      action: "create",
      type: "goal",
      title: "Run Half Marathon",
      metadata: { measure: "21.1 km" },
    });

    const updatedByTitle = await runItemAction({
      action: "update",
      type: "goal",
      title: "run half marathon",
      newTitle: "Run Full Marathon",
      metadata: { measure: "42.2 km" },
    });
    expect(updatedByTitle.item.title).toBe("Run Full Marathon");
    expect(updatedByTitle.item.metadata).toEqual({ measure: "42.2 km" });

    const renamedWithItemIdAndTitle = await runItemAction({
      action: "update",
      type: "goal",
      itemId: created.item.id,
      title: "Run 50K Ultra",
    });
    expect(renamedWithItemIdAndTitle.item.title).toBe("Run 50K Ultra");
  });
});
