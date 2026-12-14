import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface StoredItem {
  id: string;
  type: string;
  status: string;
  title: string;
  updatedAt: Date;
}

interface StoredLog {
  id: string;
  itemId: string;
  date: Date;
  value: number;
  note: string | null;
}

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    item: { findFirst: vi.fn() },
    habitLog: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@/lib/db", () => ({ db: mockDb }));

import { buildPracticeTools } from "@/lib/ai/practice-tools";

const TZ = "Asia/Ho_Chi_Minh";
const TOOL_CTX = { toolCallId: "test-call", messages: [], context: {} };

let items: StoredItem[];
let logs: StoredLog[];

function installFakeDb() {
  mockDb.item.findFirst.mockImplementation(
    async ({ where }: { where: Partial<StoredItem> & { title?: { contains: string } } }) => {
      const matches = items
        .filter(
          (i) =>
            (!where.id || i.id === where.id) &&
            i.type === where.type &&
            i.status === where.status &&
            (!where.title || i.title.toLowerCase().includes(where.title.contains.toLowerCase())),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return matches[0] ? { id: matches[0].id, title: matches[0].title } : null;
    },
  );
  mockDb.habitLog.findFirst.mockImplementation(
    async ({
      where,
      orderBy,
    }: {
      where: { itemId: string; date: { gte: Date; lt: Date } };
      orderBy: { date: "asc" | "desc" };
    }) =>
      logs
        .filter(
          (l) => l.itemId === where.itemId && l.date >= where.date.gte && l.date < where.date.lt,
        )
        .sort((a, b) => (a.date.getTime() - b.date.getTime()) * (orderBy.date === "desc" ? -1 : 1))
        .at(0) ?? null,
  );
  mockDb.habitLog.findMany.mockImplementation(
    async ({ where, take }: { where: { itemId: string }; take: number }) =>
      logs
        .filter((l) => l.itemId === where.itemId && l.note !== null && l.note !== "")
        .sort((a, b) => b.date.getTime() - a.date.getTime())
        .slice(0, take),
  );
  mockDb.habitLog.create.mockImplementation(async ({ data }: { data: Omit<StoredLog, "id"> }) => {
    const log = { id: `log-${logs.length + 1}`, ...data };
    logs.push(log);
    return log;
  });
  mockDb.habitLog.update.mockImplementation(
    async ({ where, data }: { where: { id: string }; data: Partial<StoredLog> }) => {
      const log = logs.find((l) => l.id === where.id);
      if (!log) throw new Error("not found");
      Object.assign(log, data);
      return log;
    },
  );
}

type LogPracticeArgs = Parameters<
  NonNullable<ReturnType<typeof buildPracticeTools>["logPractice"]["execute"]>
>[0];

async function run(args: LogPracticeArgs) {
  const execute = buildPracticeTools({ timezone: TZ }).logPractice.execute;
  if (!execute) throw new Error("logPractice execute handler is missing");
  const raw = await execute(args, TOOL_CTX);
  if (Symbol.asyncIterator in raw) throw new Error("Unexpected AsyncIterable result");
  return raw;
}

async function runFound(args: LogPracticeArgs) {
  const out = await run(args);
  if (!out.found) throw new Error("expected a habit match");
  return out;
}

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe("logPractice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T03:00:00.000Z")); // 10:00 ICT
    items = [
      {
        id: "h1",
        type: "habit",
        status: "active",
        title: "Luyện nghe tiếng Anh",
        updatedAt: day("2026-12-01"),
      },
      {
        id: "h2",
        type: "habit",
        status: "archived",
        title: "Luyện viết",
        updatedAt: day("2026-12-02"),
      },
      {
        id: "t1",
        type: "task",
        status: "active",
        title: "Luyện viết báo cáo",
        updatedAt: day("2026-12-03"),
      },
    ];
    logs = [];
    installFakeDb();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns found:false and writes nothing when no active habit matches", async () => {
    expect(await run({ query: "viết", line: "x" })).toEqual({ found: false });
    expect(await run({ itemId: "t1", line: "x" })).toEqual({ found: false });
    expect(mockDb.habitLog.create).not.toHaveBeenCalled();
    expect(mockDb.habitLog.update).not.toHaveBeenCalled();
  });

  it("creates today's log with value 1 and the note when none exists", async () => {
    const out = await runFound({ query: "nghe", line: "Nối âm, sửa 1 lỗi" });
    expect(mockDb.habitLog.create).toHaveBeenCalledWith({
      data: { itemId: "h1", date: day("2026-12-13"), value: 1, note: "Nối âm, sửa 1 lỗi" },
    });
    expect(out).toMatchObject({ found: true, saved: true, item: { id: "h1" } });
    expect(out.loop).toBeUndefined();
    expect(out.recent).toEqual([{ date: "2026-12-13", note: "Nối âm, sửa 1 lỗi" }]);
  });

  it("appends to an existing log today without touching value", async () => {
    logs.push({ id: "l1", itemId: "h1", date: day("2026-12-13"), value: 3, note: "Sáng" });
    await run({ itemId: "h1", line: "Tối" });
    expect(mockDb.habitLog.create).not.toHaveBeenCalled();
    expect(mockDb.habitLog.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { note: "Sáng · Tối" },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ value: 3, note: "Sáng · Tối" });
  });

  it.each([
    ["two 280-char lines", "a".repeat(280)],
    ["a saturated 500-char note", "a".repeat(500)],
  ])("keeps the whole new line within 500 chars after %s", async (_name, oldNote) => {
    logs.push({ id: "l1", itemId: "h1", date: day("2026-12-13"), value: 1, note: oldNote });
    const line = "b".repeat(280);
    const out = await runFound({ itemId: "h1", line });
    expect(out.saved).toBe(true);
    expect(logs[0].note).toHaveLength(500);
    expect(logs[0].note?.endsWith(` · ${line}`)).toBe(true);
  });

  it("writes to the newest of several legacy rows on the day and leaves the others untouched", async () => {
    logs.push(
      { id: "canon", itemId: "h1", date: day("2026-12-13"), value: 1, note: "canonical" },
      {
        id: "late",
        itemId: "h1",
        date: new Date("2026-12-13T17:00:00.000Z"),
        value: 2,
        note: "late",
      },
    );
    vi.setSystemTime(new Date("2026-12-13T16:00:00.000Z")); // 23:00 ICT, still 2026-12-13
    const out = await runFound({ itemId: "h1", line: "new" });
    expect(out.saved).toBe(true);
    expect(mockDb.habitLog.create).not.toHaveBeenCalled();
    expect(logs).toEqual([
      { id: "canon", itemId: "h1", date: day("2026-12-13"), value: 1, note: "canonical" },
      {
        id: "late",
        itemId: "h1",
        date: new Date("2026-12-13T17:00:00.000Z"),
        value: 2,
        note: "late · new",
      },
    ]);
  });

  it("returns the loop and writes nothing without a line", async () => {
    const out = await runFound({ itemId: "h1" });
    expect(out.saved).toBe(false);
    expect(out.loop).toHaveLength(6);
    expect(out.loop?.at(-1)).toBe("Xong buổi: ghi 1 dòng hôm nay luyện gì, sửa được lỗi nào.");
    expect(mockDb.habitLog.create).not.toHaveBeenCalled();
    expect(mockDb.habitLog.update).not.toHaveBeenCalled();
  });

  it("returns at most 3 non-empty notes, newest first", async () => {
    logs.push(
      { id: "a", itemId: "h1", date: day("2026-12-01"), value: 1, note: "1" },
      { id: "b", itemId: "h1", date: day("2026-12-05"), value: 1, note: "5" },
      { id: "c", itemId: "h1", date: day("2026-12-08"), value: 1, note: null },
      { id: "d", itemId: "h1", date: day("2026-12-09"), value: 1, note: "" },
      { id: "e", itemId: "h1", date: day("2026-12-03"), value: 1, note: "3" },
      { id: "f", itemId: "h1", date: day("2026-12-04"), value: 1, note: "4" },
    );
    const out = await runFound({ itemId: "h1" });
    expect(out.recent).toEqual([
      { date: "2026-12-05", note: "5" },
      { date: "2026-12-04", note: "4" },
      { date: "2026-12-03", note: "3" },
    ]);
  });

  it.each([
    ["2026-12-13T16:30:00.000Z", "2026-12-13"], // 23:30 ICT
    ["2026-12-13T17:30:00.000Z", "2026-12-14"], // 00:30 ICT next day
  ])("uses the owner's local day at %s", async (now, key) => {
    vi.setSystemTime(new Date(now));
    await run({ itemId: "h1", line: "x" });
    expect(mockDb.habitLog.create).toHaveBeenCalledWith({
      data: { itemId: "h1", date: day(key), value: 1, note: "x" },
    });
  });
});
