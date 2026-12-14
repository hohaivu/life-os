import { describe, expect, it, vi } from "vite-plus/test";
import {
  PendingActionConflictError,
  PendingActionNotFoundError,
  pendingActionListWhere,
  resolvePendingAction,
} from "@/lib/services/pending-actions";

interface MockPendingRow {
  id: string;
  source: string;
  channelRef: Record<string, unknown> | null;
  actionType: string;
  summary: string;
  payload: Record<string, unknown>;
  status: string;
  expiresAt: Date | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  error: string | null;
}

function createInMemoryPrisma(initialRow?: MockPendingRow) {
  let row: MockPendingRow | null = initialRow ? { ...initialRow } : null;
  const projects: Record<string, unknown>[] = [];
  const items: Record<string, unknown>[] = [];
  const itemUpdates: Record<string, unknown>[] = [];
  const budgetUpserts: Record<string, unknown>[] = [];

  const tx = {
    pendingAction: {
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: Partial<MockPendingRow>;
        }) => {
          if (row && row.id === where.id && row.status === where.status) {
            row = { ...row, ...data };
            return { count: 1 };
          }
          return { count: 0 };
        },
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return row && row.id === where.id ? { ...row } : null;
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<MockPendingRow> }) => {
          if (!row || row.id !== where.id) throw new Error("Not found");
          row = { ...row, ...data };
          return { ...row };
        },
      ),
    },
    domain: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => ({
        id: `dom-${where.key}`,
        key: where.key,
      })),
    },
    project: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = { id: `proj-${projects.length + 1}`, ...data };
        projects.push(created);
        return created;
      }),
    },
    item: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = { id: `item-${items.length + 1}`, ...data };
        items.push(created);
        return created;
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const upd = { id: where.id, ...data };
          itemUpdates.push(upd);
          return upd;
        },
      ),
    },
    financeBudget: {
      upsert: vi.fn(async (args: Record<string, unknown>) => {
        budgetUpserts.push(args);
        return { id: "bud-1", ...(args.create as Record<string, unknown>) };
      }),
    },
  };

  const prisma = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };

  return { prisma, tx, projects, items, itemUpdates, budgetUpserts, getRow: () => row };
}

describe("pending-actions service", () => {
  it("atomically approves and executes decompose_goal into Project + child tasks", async () => {
    const { prisma, projects, items, getRow } = createInMemoryPrisma({
      id: "pa-1",
      source: "web",
      channelRef: null,
      actionType: "decompose_goal",
      summary: "Break down TypeScript study goal",
      payload: {
        goalTitle: "Master TypeScript",
        domainKey: "growth",
        tasks: [
          { title: "Read generics guide", durationMinutes: 20 },
          { title: "Practice utility types", durationMinutes: 25 },
        ],
      },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const res = await resolvePendingAction(
      "pa-1",
      { decision: "approve", resolvedBy: "user-1" },
      prisma as never,
    );

    expect(res.action.status).toBe("executed");
    expect(res.action.resolvedBy).toBe("user-1");
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ name: "Master TypeScript", domainId: "dom-growth" });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      type: "task",
      title: "Read generics guide",
      durationMinutes: 20,
      projectId: "proj-1",
    });
    expect(getRow()?.status).toBe("executed");
  });

  it("marks PendingAction as rejected without executing mutations", async () => {
    const { prisma, projects, items } = createInMemoryPrisma({
      id: "pa-reject",
      source: "slack",
      channelRef: null,
      actionType: "decompose_goal",
      summary: "Goal to skip",
      payload: { goalTitle: "Ignored", tasks: [{ title: "Step 1" }] },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const res = await resolvePendingAction(
      "pa-reject",
      { decision: "reject", resolvedBy: "slack:U123" },
      prisma as never,
    );

    expect(res.action.status).toBe("rejected");
    expect(res.result).toBeNull();
    expect(projects).toHaveLength(0);
    expect(items).toHaveLength(0);
  });

  it("prevents concurrent double-resolve with PendingActionConflictError (409)", async () => {
    const { prisma, budgetUpserts } = createInMemoryPrisma({
      id: "pa-concurrent",
      source: "web",
      channelRef: null,
      actionType: "budget_update",
      summary: "Set Food budget",
      payload: { month: "2026-12", category: "Food", limitAmount: 5000000, currency: "VND" },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const results = await Promise.allSettled([
      resolvePendingAction(
        "pa-concurrent",
        { decision: "approve", resolvedBy: "web" },
        prisma as never,
      ),
      resolvePendingAction(
        "pa-concurrent",
        { decision: "approve", resolvedBy: "slack" },
        prisma as never,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      PendingActionConflictError,
    );
    expect((rejected[0] as PromiseRejectedResult).reason.statusCode).toBe(409);
    expect(budgetUpserts).toHaveLength(1);
  });

  it("budget_update leaves envelopeType untouched when omitted and sets it when sent", async () => {
    const pending = (id: string, payload: Record<string, unknown>): MockPendingRow => ({
      id,
      source: "web",
      channelRef: null,
      actionType: "budget_update",
      summary: "Budget",
      payload: { month: "2026-12", category: "Tết", limitAmount: 1_000_000, ...payload },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const omitted = createInMemoryPrisma(pending("pa-omit", {}));
    await resolvePendingAction(
      "pa-omit",
      { decision: "approve", resolvedBy: "web" },
      omitted.prisma as never,
    );
    const omitArgs = omitted.budgetUpserts[0] as { update: Record<string, unknown> };
    // Prisma skips undefined fields, so an existing fund keeps its type
    expect(omitArgs.update.envelopeType).toBeUndefined();
    expect(omitArgs.update).not.toHaveProperty("carryoverAmount");

    const sent = createInMemoryPrisma(pending("pa-sent", { envelopeType: "seasonal" }));
    await resolvePendingAction(
      "pa-sent",
      { decision: "approve", resolvedBy: "web" },
      sent.prisma as never,
    );
    expect(sent.budgetUpserts[0]).toMatchObject({
      update: { envelopeType: "seasonal" },
      create: { envelopeType: "seasonal" },
    });
    expect((sent.budgetUpserts[0] as { update: object }).update).not.toHaveProperty(
      "carryoverAmount",
    );

    // Converting a fund to a category budget keeps its carried balance (only the rollover writes it)
    const converted = createInMemoryPrisma(pending("pa-conv", { envelopeType: "category" }));
    await resolvePendingAction(
      "pa-conv",
      { decision: "approve", resolvedBy: "web" },
      converted.prisma as never,
    );
    expect(converted.budgetUpserts[0]).toMatchObject({ update: { envelopeType: "category" } });
    expect((converted.budgetUpserts[0] as { update: object }).update).not.toHaveProperty(
      "carryoverAmount",
    );

    const bad = createInMemoryPrisma(pending("pa-bad-type", { envelopeType: "sinking" }));
    const res = await resolvePendingAction(
      "pa-bad-type",
      { decision: "approve", resolvedBy: "web" },
      bad.prisma as never,
    );
    expect(res.action.status).toBe("failed");
    expect(bad.budgetUpserts).toHaveLength(0);
  });

  it("throws PendingActionNotFoundError (404) when row does not exist", async () => {
    const { prisma } = createInMemoryPrisma();

    await expect(
      resolvePendingAction(
        "missing-id",
        { decision: "approve", resolvedBy: "web" },
        prisma as never,
      ),
    ).rejects.toBeInstanceOf(PendingActionNotFoundError);
  });

  it("records failed status and error message when payload execution throws", async () => {
    const { prisma, getRow } = createInMemoryPrisma({
      id: "pa-bad",
      source: "web",
      channelRef: null,
      actionType: "budget_update",
      summary: "Broken budget",
      payload: { month: "invalid-month", category: "Food", limitAmount: -5 },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const res = await resolvePendingAction(
      "pa-bad",
      { decision: "approve", resolvedBy: "web" },
      prisma as never,
    );

    expect(res.action.status).toBe("failed");
    expect(res.action.error).toContain("budget_update");
    expect(getRow()?.status).toBe("failed");
  });

  it("executes reschedule cleanly when updates carry hardDeadline, promisedTo, and currentDueDate metadata", async () => {
    const { prisma, itemUpdates } = createInMemoryPrisma({
      id: "pa-resched",
      source: "web",
      channelRef: null,
      actionType: "reschedule",
      summary: "Move overdue promised task",
      payload: {
        slipReason: "low_energy",
        updates: [
          {
            itemId: "task-1",
            dueDate: "2026-12-15T10:00:00.000Z",
            hardDeadline: true,
            promisedTo: "Lan",
            currentDueDate: "2026-12-13T10:00:00.000Z",
          },
        ],
      },
      status: "pending",
      expiresAt: null,
      resolvedAt: null,
      resolvedBy: null,
      error: null,
    });

    const res = await resolvePendingAction(
      "pa-resched",
      { decision: "approve", resolvedBy: "user-1" },
      prisma as never,
    );

    expect(res.action.status).toBe("executed");
    expect(itemUpdates).toHaveLength(1);
    expect(itemUpdates[0]).toEqual({
      id: "task-1",
      rescheduleCount: { increment: 1 },
      dueDate: new Date("2026-12-15T10:00:00.000Z"),
      lastSlipReason: "low_energy",
    });
  });
});

describe("pendingActionListWhere", () => {
  it("adds non-expired OR clause for pending status using explicit now", () => {
    const now = new Date("2026-12-13T00:00:00.000Z");

    expect(pendingActionListWhere("pending", now)).toEqual({
      status: "pending",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    });
  });

  it("defaults now to a Date instance for pending status", () => {
    expect(pendingActionListWhere("pending")).toEqual({
      status: "pending",
      OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
    });
  });

  it.each(["all", undefined, ""])("returns empty where filter when status is %j", (status) => {
    expect(pendingActionListWhere(status)).toEqual({});
  });

  it.each(["rejected", "approved", "executed"])(
    "filters strictly by status without expiry clause for %s",
    (status) => {
      expect(pendingActionListWhere(status)).toEqual({ status });
    },
  );
});
