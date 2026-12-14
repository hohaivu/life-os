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
    create: vi.fn(async ({ data }: { data: Data }) => {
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
    deleteMany: vi.fn(
      async ({ where }: { where: { id?: string; expiresAt?: { lt: Date } } }) => {
        const lt = where.expiresAt?.lt;
        const doomed = rows.filter((r) =>
          lt ? r.expiresAt !== null && r.expiresAt < lt : r.id === where.id,
        );
        for (const r of doomed) rows.splice(rows.indexOf(r), 1);
        return { count: doomed.length };
      },
    ),
  };

  return { rows, userMemory };
}
