import type { UserMemory } from "@prisma/client";
import { vi } from "vite-plus/test";

type Data = Partial<Omit<UserMemory, "evidenceCount">> & {
  evidenceCount?: number | { increment: number };
};

// In-memory stand-in for db.userMemory covering the calls the memory service makes.
export function createUserMemoryFake() {
  const rows: UserMemory[] = [];
  let seq = 0;

  function apply(row: UserMemory, data: Data) {
    const { evidenceCount, ...rest } = data;
    Object.assign(row, rest, { updatedAt: new Date(Date.now() + ++seq) });
    if (typeof evidenceCount === "number") row.evidenceCount = evidenceCount;
    else if (evidenceCount) row.evidenceCount += evidenceCount.increment;
  }

  const userMemory = {
    findMany: vi.fn(async (args?: { take?: number }) =>
      [...rows]
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, args?.take ?? rows.length)
        .map((r) => ({ ...r })),
    ),
    findUnique: vi.fn(async ({ where }: { where: { id?: string; key?: string } }) => {
      const row = rows.find((r) => (where.id ? r.id === where.id : r.key === where.key));
      return row ? { ...row } : null;
    }),
    findUniqueOrThrow: vi.fn(async ({ where }: { where: { key: string } }) => {
      const row = rows.find((r) => r.key === where.key);
      if (!row) throw new Error("No record found");
      return { ...row };
    }),
    create: vi.fn(async ({ data }: { data: Data }) => {
      if (rows.some((r) => r.key === data.key)) throw new Error("Unique constraint failed on key");
      const row: UserMemory = {
        id: `mem-${++seq}`,
        category: "",
        key: "",
        value: "",
        confidence: 1,
        evidenceCount: 1,
        source: "explicit",
        lastObservedAt: new Date(),
        expiresAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      apply(row, data);
      rows.push(row);
      return { ...row };
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Data }) => {
      const row = rows.find((r) => r.id === where.id);
      if (!row) throw new Error("Record to update not found");
      apply(row, data);
      return { ...row };
    }),
    // Atomic like Postgres: the where clause is checked at write time.
    updateMany: vi.fn(
      async ({ where, data }: { where: { key: string; source: { not: string } }; data: Data }) => {
        const row = rows.find((r) => r.key === where.key && r.source !== where.source.not);
        if (!row) return { count: 0 };
        apply(row, data);
        return { count: 1 };
      },
    ),
    upsert: vi.fn(
      async ({ where, create, update }: { where: { key: string }; create: Data; update: Data }) => {
        const row = rows.find((r) => r.key === where.key);
        if (!row) return userMemory.create({ data: create });
        apply(row, update);
        return { ...row };
      },
    ),
    deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
      const i = rows.findIndex((r) => r.id === where.id);
      if (i === -1) return { count: 0 };
      rows.splice(i, 1);
      return { count: 1 };
    }),
  };

  return { rows, userMemory };
}
