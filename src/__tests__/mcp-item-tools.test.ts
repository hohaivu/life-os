import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { z } from "zod";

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

interface StoredProject {
  id: string;
  name: string;
  description: string | null;
  color: string;
  icon: string | null;
  domainId: string | null;
  status: string;
  progress: number;
  startDate: Date | null;
  targetDate: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ProjectIncludeSpec {
  domain?: unknown;
  _count?: unknown;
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
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    project: {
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

  const seedTimestamp = new Date("2026-12-01T00:00:00.000Z");
  const projects = new Map<string, StoredProject>([
    [
      "proj-1",
      {
        id: "proj-1",
        name: "Q4 Launch",
        description: null,
        color: "#71717a",
        icon: null,
        domainId: null,
        status: "active",
        progress: 0,
        startDate: null,
        targetDate: null,
        completedAt: null,
        createdAt: seedTimestamp,
        updatedAt: seedTimestamp,
      },
    ],
  ]);
  let projectSeq = 1;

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
      const proj = item.projectId ? projects.get(item.projectId) : undefined;
      out.project = proj ? { id: proj.id, name: proj.name } : null;
    }
    if (include?.tags) {
      out.tags = item.tags.map((name) => ({ tag: { name } }));
    }
    return out;
  }

  function serializeProjectWithInclude(project: StoredProject, include?: ProjectIncludeSpec) {
    const out: Record<string, unknown> = { ...project };
    if (include?.domain) {
      const dom = resolveDomain(project.domainId);
      out.domain = dom ? { key: dom.key, name: dom.name } : null;
    }
    if (include?._count) {
      let itemCount = 0;
      for (const item of items.values()) {
        if (item.projectId === project.id) itemCount += 1;
      }
      out._count = { items: itemCount };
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

  mockDb.project.create.mockImplementation(
    async ({ data, include }: { data: Partial<StoredProject>; include?: ProjectIncludeSpec }) => {
      const id = data.id ?? `proj-${++projectSeq}`;
      const now = new Date(Date.now() + projectSeq);
      const created: StoredProject = {
        id,
        name: data.name ?? "",
        description: data.description ?? null,
        color: data.color ?? "#71717a",
        icon: data.icon ?? null,
        domainId: data.domainId ?? null,
        status: data.status ?? "active",
        progress: data.progress ?? 0,
        startDate: data.startDate ?? null,
        targetDate: data.targetDate ?? null,
        completedAt: data.completedAt ?? null,
        createdAt: data.createdAt ?? now,
        updatedAt: data.updatedAt ?? now,
      };
      projects.set(created.id, created);
      return serializeProjectWithInclude(created, include);
    },
  );

  mockDb.project.findUnique.mockImplementation(
    async ({ where, include }: { where: { id: string }; include?: ProjectIncludeSpec }) => {
      const found = projects.get(where.id);
      return found ? serializeProjectWithInclude(found, include) : null;
    },
  );

  mockDb.project.findMany.mockImplementation(
    async ({
      where,
      include,
    }: {
      where?: {
        name?: { contains?: string };
      };
      include?: ProjectIncludeSpec;
    } = {}) => {
      const result: StoredProject[] = [];
      for (const project of projects.values()) {
        if (
          where?.name?.contains &&
          !project.name.toLowerCase().includes(where.name.contains.toLowerCase())
        ) {
          continue;
        }
        result.push(project);
      }
      result.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return result.map((project) => serializeProjectWithInclude(project, include));
    },
  );

  mockDb.project.update.mockImplementation(
    async ({
      where,
      data,
      include,
    }: {
      where: { id: string };
      data: Partial<StoredProject>;
      include?: ProjectIncludeSpec;
    }) => {
      const existing = projects.get(where.id);
      if (!existing) {
        throw new Error(`Project not found: ${where.id}`);
      }
      const updated: StoredProject = {
        ...existing,
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
        ...(data.icon !== undefined ? { icon: data.icon } : {}),
        ...(data.domainId !== undefined ? { domainId: data.domainId } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.progress !== undefined ? { progress: data.progress } : {}),
        ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
        ...(data.targetDate !== undefined ? { targetDate: data.targetDate } : {}),
        ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
        updatedAt: new Date(existing.updatedAt.getTime() + 1000),
      };
      projects.set(updated.id, updated);
      return serializeProjectWithInclude(updated, include);
    },
  );

  return { items, projects, domains };
}

type ManageItemArgs = Parameters<
  NonNullable<ReturnType<typeof buildItemTools>["manageItem"]["execute"]>
>[0];

type ManageProjectArgs = Parameters<
  NonNullable<ReturnType<typeof buildItemTools>["manageProject"]["execute"]>
>[0];

async function runManageItem(args: ManageItemArgs) {
  const tools = buildItemTools();
  const execute = tools.manageItem.execute;
  if (!execute) {
    throw new Error("manageItem execute handler is missing");
  }
  return execute(args, { toolCallId: "t", messages: [], context: {} });
}

async function runManageProject(args: ManageProjectArgs) {
  const tools = buildItemTools();
  const execute = tools.manageProject.execute;
  if (!execute) {
    throw new Error("manageProject execute handler is missing");
  }
  const result = await execute(args, { toolCallId: "t", messages: [], context: {} });
  if (!("project" in result) || !result.project) {
    throw new Error("Expected project in manageProject result");
  }
  return { action: result.action, project: result.project };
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
    vi.useFakeTimers();
    try {
      const firstCompletionTime = new Date("2026-12-10T10:00:00.000Z");
      vi.setSystemTime(new Date("2026-12-09T09:00:00.000Z"));

      const created = await runItemAction({
        action: "create",
        type: "milestone",
        title: "Launch Beta",
        domainKey: "work",
      });
      expect(created.item.completedAt).toBeNull();

      vi.setSystemTime(firstCompletionTime);
      const completed = await runItemAction({
        action: "complete",
        type: "milestone",
        itemId: created.item.id,
      });
      expect(completed.action).toBe("complete");
      expect(completed.item.status).toBe("done");
      expect(completed.item.completedAt).toBe(firstCompletionTime.toISOString());
      expect(store.items.get(created.item.id)?.completedAt?.toISOString()).toBe(
        firstCompletionTime.toISOString(),
      );

      // Repeated done at a distinct later time keeps the original completedAt timestamp
      vi.setSystemTime(new Date("2026-12-11T15:30:00.000Z"));
      const repeatedDone = await runItemAction({
        action: "update",
        type: "milestone",
        itemId: created.item.id,
        status: "done",
        newTitle: "Launch Beta v1",
      });
      expect(repeatedDone.item.completedAt).toBe(firstCompletionTime.toISOString());
      expect(store.items.get(created.item.id)?.completedAt?.toISOString()).toBe(
        firstCompletionTime.toISOString(),
      );
      expect(repeatedDone.item.title).toBe("Launch Beta v1");

      // Repeated complete action at a later time also keeps the original completedAt timestamp
      vi.setSystemTime(new Date("2026-12-12T08:00:00.000Z"));
      const repeatedComplete = await runItemAction({
        action: "complete",
        type: "milestone",
        itemId: created.item.id,
      });
      expect(repeatedComplete.item.completedAt).toBe(firstCompletionTime.toISOString());
      expect(store.items.get(created.item.id)?.completedAt?.toISOString()).toBe(
        firstCompletionTime.toISOString(),
      );

      // Archiving leaves completedAt unchanged
      vi.setSystemTime(new Date("2026-12-13T09:00:00.000Z"));
      const archivedWhileDone = await runItemAction({
        action: "update",
        type: "milestone",
        itemId: created.item.id,
        status: "archived",
      });
      expect(archivedWhileDone.item.status).toBe("archived");
      expect(archivedWhileDone.item.completedAt).toBe(firstCompletionTime.toISOString());
      expect(store.items.get(created.item.id)?.completedAt?.toISOString()).toBe(
        firstCompletionTime.toISOString(),
      );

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
        expect(store.items.get(created.item.id)?.completedAt).toBeNull();
      }
    } finally {
      vi.useRealTimers();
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
    const tools = buildItemTools();
    const schema = tools.manageItem.inputSchema as unknown as z.ZodType;
    expect(
      schema.safeParse({
        action: "create",
        type: "goal",
        title: "Goal with unknown metadata key",
        metadata: { measure: "Target", ratingTypo: 3 },
      }).success,
    ).toBe(false);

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
    const goal = await runItemAction({
      action: "create",
      type: "goal",
      title: "Valid goal",
      metadata: { measure: "Ship" },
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
        action: "archive",
        type: "goal",
        itemId: goal.item.id,
        metadata: { author: "Ada" },
      }),
    ).rejects.toThrow("metadata.author is not valid for goal");
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(store.items.get(goal.item.id)?.status).toBe("active");

    await expect(
      runManageItem({
        action: "archive",
        type: "goal",
        itemId: bookmark.item.id,
        metadata: { author: "Ada" },
      }),
    ).rejects.toThrow("goal item not found.");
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
    const milestone = await runItemAction({
      action: "create",
      type: "milestone",
      title: "A milestone",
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
      runManageItem({ action: "complete", type: "note", itemId: milestone.item.id }),
    ).rejects.toThrow("note item not found.");
    await expect(
      runManageItem({ action: "archive", type: "idea", itemId: "task-1" }),
    ).rejects.toThrow("idea item not found.");

    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.item.create).not.toHaveBeenCalled();
    expect(mockDb.item.delete).not.toHaveBeenCalled();
    expect(store.items.get("task-1")?.title).toBe("Regular task");
    expect(store.items.get(milestone.item.id)?.status).toBe("active");
    expect(store.items.get(milestone.item.id)?.completedAt).toBeNull();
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
      domainKey: "work",
      tags: ["Running"],
      metadata: { measure: "21.1 km" },
    });

    vi.clearAllMocks();
    const fetchedByTitle = await runItemAction({
      action: "get",
      type: "goal",
      title: "run half marathon",
    });
    expect(fetchedByTitle.item).toMatchObject({
      id: created.item.id,
      domain: "work",
      tags: ["running"],
      metadata: { measure: "21.1 km" },
    });
    expect(mockDb.item.findUnique).not.toHaveBeenCalled();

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

  it("rejects unresolvable domainKey on create and update without writing, while keeping omitted domainKey behavior unchanged", async () => {
    const existing = await runItemAction({
      action: "create",
      type: "goal",
      title: "Existing Work Goal",
      domainKey: "work",
    });

    delete store.domains.growth;
    vi.clearAllMocks();

    await expect(
      runManageItem({
        action: "create",
        type: "goal",
        title: "Bad Domain Goal",
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.item.create).not.toHaveBeenCalled();

    await expect(
      runManageItem({
        action: "update",
        type: "goal",
        itemId: existing.item.id,
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(store.items.get(existing.item.id)?.domainId).toBe("dom-work");

    await expect(
      runManageItem({
        action: "archive",
        type: "goal",
        itemId: existing.item.id,
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(store.items.get(existing.item.id)?.status).toBe("active");

    await expect(
      runManageItem({
        action: "get",
        type: "goal",
        itemId: existing.item.id,
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.item.findUnique).not.toHaveBeenCalled();

    const omittedCreate = await runItemAction({
      action: "create",
      type: "note",
      title: "No domain note",
    });
    expect(omittedCreate.item.domain).toBeNull();

    const omittedUpdate = await runItemAction({
      action: "update",
      type: "goal",
      itemId: existing.item.id,
      newTitle: "Renamed Work Goal",
    });
    expect(omittedUpdate.item.title).toBe("Renamed Work Goal");
    expect(omittedUpdate.item.domain).toBe("work");
    expect(store.items.get(existing.item.id)?.domainId).toBe("dom-work");
  });
});

describe("manageProject tool", () => {
  let store: ReturnType<typeof installInMemoryItemDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    store = installInMemoryItemDb();
  });

  it("round-trips create with full fields or DB defaults and gets by trimmed case-insensitive name", async () => {
    const created = await runManageProject({
      action: "create",
      name: "Work Platform Migration",
      description: "Migrate legacy services to TanStack Start",
      color: "#2563eb",
      icon: "rocket",
      domainKey: "work",
      status: "active",
      progress: 25,
      startDate: "2026-12-01T00:00:00.000Z",
      targetDate: "2027-01-15T00:00:00.000Z",
    });

    expect(created.action).toBe("create");
    expect(created.project).toMatchObject({
      id: created.project.id,
      name: "Work Platform Migration",
      description: "Migrate legacy services to TanStack Start",
      color: "#2563eb",
      icon: "rocket",
      domain: "work",
      status: "active",
      progress: 25,
      startDate: "2026-12-01T00:00:00.000Z",
      targetDate: "2027-01-15T00:00:00.000Z",
      completedAt: null,
      itemCount: 0,
    });
    expect(created.project.createdAt).toEqual(expect.any(String));
    expect(created.project.updatedAt).toEqual(expect.any(String));

    const fetched = await runManageProject({
      action: "get",
      name: "  work platform migration  ",
    });
    expect(fetched).toEqual({
      action: "get",
      project: created.project,
    });

    const minimal = await runManageProject({
      action: "create",
      name: "Defaults Check",
    });
    expect(minimal.project).toMatchObject({
      name: "Defaults Check",
      description: null,
      color: "#71717a",
      icon: null,
      domain: null,
      status: "active",
      progress: 0,
      startDate: null,
      targetDate: null,
      completedAt: null,
      itemCount: 0,
    });
  });

  it("partially updates supplied fields, renames via newName, never derives completedAt, and archives without deleting or unlinking items", async () => {
    const created = await runManageProject({
      action: "create",
      name: "Q1 Product Launch",
      description: "Coordinate launch checklist",
      color: "#16a34a",
      icon: "flag",
      domainKey: "work",
      progress: 10,
      startDate: "2026-12-10T00:00:00.000Z",
      targetDate: "2027-02-01T00:00:00.000Z",
    });

    await runManageItem({
      action: "create",
      type: "goal",
      title: "Zero P0 bugs at launch",
      projectId: created.project.id,
      domainKey: "work",
    });

    const beforeUpdate = await runManageProject({
      action: "get",
      projectId: created.project.id,
    });
    expect(beforeUpdate.project.itemCount).toBe(1);

    const partial = await runManageProject({
      action: "update",
      projectId: created.project.id,
      progress: 40,
      status: "paused",
    });
    expect(partial).toMatchObject({
      action: "update",
      project: {
        id: created.project.id,
        name: "Q1 Product Launch",
        description: "Coordinate launch checklist",
        color: "#16a34a",
        icon: "flag",
        domain: "work",
        status: "paused",
        progress: 40,
        startDate: "2026-12-10T00:00:00.000Z",
        targetDate: "2027-02-01T00:00:00.000Z",
        completedAt: null,
        itemCount: 1,
      },
    });

    const staleNameUpdate = await runManageProject({
      action: "update",
      projectId: created.project.id,
      name: "Old Stale Title",
      progress: 55,
    });
    expect(staleNameUpdate.project.name).toBe("Q1 Product Launch");
    expect(staleNameUpdate.project.progress).toBe(55);
    expect(store.projects.get(created.project.id)?.name).toBe("Q1 Product Launch");

    const explicitRenameById = await runManageProject({
      action: "update",
      projectId: created.project.id,
      newName: "Q1 Product Launch v2",
    });
    expect(explicitRenameById.project.name).toBe("Q1 Product Launch v2");

    const completed = await runManageProject({
      action: "update",
      name: "q1 product launch v2",
      newName: "Q1 Product Launch Shipped",
      status: "completed",
    });
    expect(completed.project.name).toBe("Q1 Product Launch Shipped");
    expect(completed.project.status).toBe("completed");
    expect(completed.project.completedAt).toBeNull();
    expect(completed.project.progress).toBe(55);

    vi.clearAllMocks();
    const archived = await runManageProject({
      action: "update",
      projectId: created.project.id,
      status: "archived",
    });
    expect(archived.project.status).toBe("archived");
    expect(archived.project.itemCount).toBe(1);
    expect(mockDb.project.delete).not.toHaveBeenCalled();
    expect(mockDb.item.update).not.toHaveBeenCalled();
    expect(mockDb.item.updateMany).not.toHaveBeenCalled();
    expect(Array.from(store.items.values())[0]?.projectId).toBe(created.project.id);

    const fetchedArchived = await runManageProject({
      action: "get",
      projectId: created.project.id,
    });
    expect(fetchedArchived.project.status).toBe("archived");

    const cleared = await runManageProject({
      action: "update",
      projectId: created.project.id,
      description: null,
      icon: null,
      startDate: null,
      targetDate: null,
    });
    expect(cleared.project).toMatchObject({
      description: null,
      icon: null,
      startDate: null,
      targetDate: null,
      color: "#16a34a",
      domain: "work",
    });
  });

  it("throws when multiple projects match a name, succeeds by projectId, and rejects substring-only name lookup", async () => {
    const first = await runManageProject({
      action: "create",
      name: "Website Redesign",
      domainKey: "work",
    });
    const second = await runManageProject({
      action: "create",
      name: "website redesign",
      domainKey: "growth",
    });

    await expect(
      runManageProject({
        action: "get",
        name: "Website Redesign",
      }),
    ).rejects.toThrow(
      new RegExp(
        `^Multiple projects match name "Website Redesign" \\((?:${first.project.id}, ${second.project.id}|${second.project.id}, ${first.project.id})\\)\\. Please provide projectId\\.$`,
      ),
    );

    vi.clearAllMocks();
    await expect(
      runManageProject({
        action: "update",
        name: "Website Redesign",
        progress: 50,
      }),
    ).rejects.toThrow("Please provide projectId.");
    expect(mockDb.project.update).not.toHaveBeenCalled();

    const byFirstId = await runManageProject({
      action: "get",
      projectId: first.project.id,
    });
    const bySecondId = await runManageProject({
      action: "get",
      projectId: second.project.id,
    });
    expect(byFirstId.project.domain).toBe("work");
    expect(bySecondId.project.domain).toBe("growth");

    await expect(
      runManageProject({
        action: "get",
        name: "Website",
      }),
    ).rejects.toThrow("Project not found.");
  });

  it("rejects unknown projectId and missing create name before writing", async () => {
    await expect(
      runManageProject({
        action: "get",
        projectId: "proj-does-not-exist",
      }),
    ).rejects.toThrow("Project not found.");

    await expect(
      runManageProject({
        action: "update",
        projectId: "proj-does-not-exist",
        progress: 80,
      }),
    ).rejects.toThrow("Project not found.");
    expect(mockDb.project.update).not.toHaveBeenCalled();

    await expect(
      runManageProject({
        action: "create",
      }),
    ).rejects.toThrow("Creating a project requires 'name'.");
    expect(mockDb.project.create).not.toHaveBeenCalled();
  });

  it("validates manageProject inputSchema bounds and allowed values", () => {
    const tools = buildItemTools();
    const schema = tools.manageProject.inputSchema as unknown as z.ZodType;
    expect(typeof schema.safeParse).toBe("function");

    expect(
      schema.safeParse({
        action: "create",
        name: "Valid Project",
        domainKey: "work",
        progress: 100,
        status: "active",
      }).success,
    ).toBe(true);

    expect(
      schema.safeParse({
        action: "create",
        name: "Bad Progress Over",
        progress: 101,
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "update",
        projectId: "proj-1",
        progress: -1,
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "update",
        projectId: "proj-1",
        progress: 12.5,
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "delete",
        projectId: "proj-1",
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "create",
        name: "x".repeat(201),
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "create",
        name: "Color too long",
        color: "c".repeat(51),
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        action: "create",
        name: "Icon too long",
        icon: "i".repeat(51),
      }).success,
    ).toBe(false);
  });

  it("rejects unresolvable domainKey on create and update without writing, while keeping omitted domainKey behavior unchanged", async () => {
    const existing = await runManageProject({
      action: "create",
      name: "Work Project",
      domainKey: "work",
    });

    delete store.domains.growth;
    vi.clearAllMocks();

    await expect(
      runManageProject({
        action: "create",
        name: "Bad Domain Project",
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.project.create).not.toHaveBeenCalled();

    await expect(
      runManageProject({
        action: "update",
        projectId: existing.project.id,
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.project.update).not.toHaveBeenCalled();
    expect(store.projects.get(existing.project.id)?.domainId).toBe("dom-work");

    await expect(
      runManageProject({
        action: "get",
        projectId: existing.project.id,
        domainKey: "growth",
      }),
    ).rejects.toThrow("Unknown domain 'growth': no Domain row with that key");
    expect(mockDb.project.findUnique).not.toHaveBeenCalled();

    const omittedCreate = await runManageProject({
      action: "create",
      name: "Unscoped Project",
    });
    expect(omittedCreate.project.domain).toBeNull();

    const omittedUpdate = await runManageProject({
      action: "update",
      projectId: existing.project.id,
      progress: 50,
    });
    expect(omittedUpdate.project.progress).toBe(50);
    expect(omittedUpdate.project.domain).toBe("work");
    expect(store.projects.get(existing.project.id)?.domainId).toBe("dom-work");
  });
});
