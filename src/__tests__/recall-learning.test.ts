import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    item: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));

import { buildItemTools } from "@/lib/ai/item-tools";

const QUESTION = "Không nhìn lại bài, bạn còn nhớ ý nào dùng được cho việc hiện tại?";

async function runRecall(topic: string) {
  const execute = buildItemTools().recallLearning.execute;
  if (!execute) throw new Error("recallLearning execute handler is missing");
  return execute({ topic }, { toolCallId: "t", messages: [], context: {} });
}

describe("recallLearning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries recent non-archived notes and bookmarks on the topic", async () => {
    mockDb.item.findMany.mockResolvedValue([]);

    await runRecall("  đàm phán lương ");

    expect(mockDb.item.findMany).toHaveBeenCalledWith({
      where: {
        type: { in: ["note", "bookmark"] },
        status: { not: "archived" },
        OR: [
          { title: { contains: "đàm phán lương", mode: "insensitive" } },
          { content: { contains: "đàm phán lương", mode: "insensitive" } },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 3,
      select: { id: true, title: true, type: true, content: true },
    });
  });

  it("returns the fixed question and at most 3 trimmed takeaways capped at 280 chars", async () => {
    // Fake honours `take` like Prisma does.
    const rowsFor = (rows: unknown[]) =>
      mockDb.item.findMany.mockImplementationOnce(async ({ take }: { take: number }) =>
        rows.slice(0, take),
      );
    rowsFor([
      { id: "n1", title: "Long", type: "note", content: `  ${"a".repeat(400)}  ` },
      { id: "n2", title: "Blank", type: "note", content: "   " },
      { id: "n3", title: "Null", type: "note", content: null },
    ]);
    expect(await runRecall("lương")).toEqual({
      question: QUESTION,
      notes: [
        { id: "n1", title: "Long", type: "note", takeaway: "a".repeat(280) },
        { id: "n2", title: "Blank", type: "note", takeaway: null },
        { id: "n3", title: "Null", type: "note", takeaway: null },
      ],
    });

    rowsFor(
      Array.from({ length: 5 }, (_, i) => ({
        id: `b${i}`,
        title: "Book",
        type: "bookmark",
        content: "  Neo giá cao trước  ",
      })),
    );
    const book = { title: "Book", type: "bookmark", takeaway: "Neo giá cao trước" };
    expect(await runRecall("lương")).toEqual({
      question: QUESTION,
      notes: [0, 1, 2].map((i) => ({ id: `b${i}`, ...book })),
    });
  });

  it("still asks the question when nothing matches and never writes", async () => {
    mockDb.item.findMany.mockResolvedValue([]);

    const result = await runRecall("không có");

    expect(result).toEqual({ question: QUESTION, notes: [] });
    for (const fn of [
      mockDb.item.create,
      mockDb.item.update,
      mockDb.item.updateMany,
      mockDb.item.upsert,
      mockDb.item.delete,
      mockDb.item.deleteMany,
    ]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});
