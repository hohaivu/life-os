import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { z } from "zod";

interface StoredTaskItem {
  id: string;
  type: string;
  title: string;
  status: string;
  commitment: string;
  hardDeadline: boolean;
  promisedTo: string | null;
  priority: number;
  energy: number;
  dueDate: Date | null;
  scheduledAt: Date | null;
  durationMinutes: number | null;
  rescheduleCount: number;
  lastSlipReason: string | null;
  domain: { key: string } | null;
  updatedAt: Date;
}

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    item: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    checkIn: {
      findFirst: vi.fn(async (): Promise<{ energy: number } | null> => null),
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

import { buildFocusTools, STUCK_REASON_VALUES, type StuckReason } from "@/lib/ai/focus-tools";

function installInMemoryTasks(seed: StoredTaskItem[]) {
  const items = new Map<string, StoredTaskItem>(seed.map((item) => [item.id, { ...item }]));

  function project(item: StoredTaskItem, select?: Record<string, unknown>) {
    if (!select) return { ...item };
    const out: Record<string, unknown> = {};
    for (const [key, enabled] of Object.entries(select)) {
      if (enabled && key in item) {
        out[key] = item[key as keyof StoredTaskItem];
      }
    }
    return out;
  }

  mockDb.item.findUnique.mockImplementation(
    async ({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) => {
      const found = items.get(where.id);
      return found ? project(found, select) : null;
    },
  );

  mockDb.item.findMany.mockImplementation(
    async ({
      where,
      select,
      take,
    }: {
      where?: {
        type?: string;
        status?: string;
        commitment?: { in?: string[] };
        title?: { contains?: string; mode?: string };
      };
      select?: Record<string, unknown>;
      take?: number;
    } = {}) => {
      const results: StoredTaskItem[] = [];
      for (const item of items.values()) {
        if (where?.type && item.type !== where.type) continue;
        if (where?.status && item.status !== where.status) continue;
        if (where?.commitment?.in && !where.commitment.in.includes(item.commitment)) continue;
        if (where?.title?.contains) {
          const needle = where.title.contains.toLowerCase();
          if (!item.title.toLowerCase().includes(needle)) continue;
        }
        results.push(item);
      }
      results.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      const limited = take !== undefined ? results.slice(0, take) : results;
      return limited.map((item) => project(item, select));
    },
  );

  mockDb.item.update.mockImplementation(
    async ({ where, data }: { where: { id: string }; data: Partial<StoredTaskItem> }) => {
      const existing = items.get(where.id);
      if (!existing) throw new Error(`Item not found: ${where.id}`);
      const updated: StoredTaskItem = {
        ...existing,
        ...data,
        updatedAt: new Date(existing.updatedAt.getTime() + 1000),
      };
      items.set(updated.id, updated);
      return { ...updated };
    },
  );

  return items;
}

const TOOL_CTX = { toolCallId: "test-call", messages: [], context: {} };

type SuggestNextTaskArgs = Parameters<
  NonNullable<ReturnType<typeof buildFocusTools>["suggestNextTask"]["execute"]>
>[0];
type UnstickMeArgs = Parameters<
  NonNullable<ReturnType<typeof buildFocusTools>["unstickMe"]["execute"]>
>[0];

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return typeof value === "object" && value !== null && Symbol.asyncIterator in value;
}

async function runSuggestNextTask(
  tools: ReturnType<typeof buildFocusTools>,
  args: SuggestNextTaskArgs,
) {
  const execute = tools.suggestNextTask.execute;
  if (!execute) throw new Error("suggestNextTask execute handler is missing");
  const raw = await execute(args, TOOL_CTX);
  if (isAsyncIterable(raw)) throw new Error("Unexpected AsyncIterable result");
  return raw;
}

async function runUnstickMe(tools: ReturnType<typeof buildFocusTools>, args: UnstickMeArgs) {
  const execute = tools.unstickMe.execute;
  if (!execute) throw new Error("unstickMe execute handler is missing");
  const raw = await execute(args, TOOL_CTX);
  if (isAsyncIterable(raw)) throw new Error("Unexpected AsyncIterable result");
  return raw;
}

describe("focus tools (suggestNextTask & unstickMe)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T03:00:00.000Z")); // 10:00 ICT
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("suggestNextTask", () => {
    it("returns one main + one light task and respects optional energy without altering selection", async () => {
      installInMemoryTasks([
        {
          id: "t-main",
          type: "task",
          title: "Viết báo cáo tuần",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 3,
          energy: 3,
          dueDate: new Date("2026-12-13T10:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 45,
          rescheduleCount: 1,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
        {
          id: "t-light",
          type: "task",
          title: "Dọn hộp thư đến",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 1,
          energy: 1,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "life" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
        {
          id: "t-extra",
          type: "task",
          title: "Đọc tài liệu kiến trúc",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 2,
          energy: 2,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 30,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "growth" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });

      const normalRes = await runSuggestNextTask(tools, {});
      const lowEnergyRes = await runSuggestNextTask(tools, { energy: 1 });
      const highEnergyRes = await runSuggestNextTask(tools, { energy: 3 });

      expect(normalRes).toEqual({
        main: {
          id: "t-main",
          title: "Viết báo cáo tuần",
          dueDate: "2026-12-13T10:00:00.000Z",
          durationMinutes: 45,
          rescheduleCount: 1,
          hardDeadline: false,
          promisedTo: null,
          domain: "work",
        },
        light: {
          id: "t-light",
          title: "Dọn hộp thư đến",
          dueDate: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          hardDeadline: false,
          promisedTo: null,
          domain: "life",
        },
        intensity: "normal",
        note: expect.stringContaining("nếu hôm nay hơi đuối"),
        freeMinutes: null,
        nextEvent: null,
        energy: null,
        energySource: null,
      });

      expect(lowEnergyRes.main).toEqual(normalRes.main);
      expect(lowEnergyRes.light).toEqual(normalRes.light);
      expect(lowEnergyRes.intensity).toBe("light");
      expect(lowEnergyRes.note).toContain("nếu hôm nay hơi đuối");

      expect(highEnergyRes.main).toEqual(normalRes.main);
      expect(highEnergyRes.light).toEqual(normalRes.light);
      expect(highEnergyRes.intensity).toBe("normal");
      expect(lowEnergyRes).toMatchObject({ energy: 1, energySource: "input" });

      // Today's check-in fills in a missing energy; an explicit energy still wins.
      mockDb.checkIn.findFirst.mockResolvedValueOnce({ energy: 1 });
      const fromCheckIn = await runSuggestNextTask(tools, {});
      const inputWins = await runSuggestNextTask(tools, { energy: 3 });
      expect(fromCheckIn).toEqual({ ...lowEnergyRes, energySource: "checkIn" });
      expect(inputWins).toEqual({ ...highEnergyRes, energy: 3, energySource: "input" });
      expect(mockDb.checkIn.create).not.toHaveBeenCalled();
    });

    it("returns { main: null, light: null } on empty tasks and validates energy schema", async () => {
      installInMemoryTasks([]);
      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const schema = tools.suggestNextTask.inputSchema as unknown as z.ZodType;

      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ energy: 0 }).success).toBe(false);
      expect(schema.safeParse({ energy: 4 }).success).toBe(false);
      expect(schema.safeParse({ energy: 1.5 }).success).toBe(false);

      const res = await runSuggestNextTask(tools, {});
      expect(res).toEqual({
        main: null,
        light: null,
        intensity: "normal",
        note: expect.stringContaining("Không có việc nào đang mở"),
        freeMinutes: null,
        nextEvent: null,
        energy: null,
        energySource: null,
      });
    });

    it("reads today's calendar events: a short gap makes intensity light and the note names the event", async () => {
      installInMemoryTasks([
        {
          id: "t-main",
          type: "task",
          title: "Viết báo cáo tuần",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 3,
          energy: 3,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 45,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
        {
          id: "t-light",
          type: "task",
          title: "Dọn hộp thư đến",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 1,
          energy: 1,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "life" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
      ]);
      const taskFindMany = mockDb.item.findMany.getMockImplementation();
      if (!taskFindMany) throw new Error("findMany mock is missing");
      mockDb.item.findMany.mockImplementation(async (args: { where?: { type?: string } }) =>
        args.where?.type === "event"
          ? [
              {
                id: "ev-1",
                title: "Họp nhóm",
                timeBlockStart: new Date("2026-12-13T03:20:00.000Z"), // now + 20 min
                timeBlockEnd: new Date("2026-12-13T04:00:00.000Z"),
              },
            ]
          : taskFindMany(args),
      );

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const res = await runSuggestNextTask(tools, { energy: 3 });

      expect(res.main?.id).toBe("t-main");
      expect(res.light?.id).toBe("t-light");
      expect(res.intensity).toBe("light");
      expect(res.freeMinutes).toBe(20);
      expect(res.nextEvent).toEqual({
        id: "ev-1",
        title: "Họp nhóm",
        startsAt: "2026-12-13T03:20:00.000Z",
      });
      expect(res.note).toContain("20 phút");
      expect(res.note).toContain("Họp nhóm");
    });

    it("surfaces hardDeadline and promisedTo, excludes idea/want, and prioritizes real obligations due today", async () => {
      installInMemoryTasks([
        {
          id: "t-idea",
          type: "task",
          title: "Ý tưởng phụ",
          status: "active",
          commitment: "idea",
          hardDeadline: false,
          promisedTo: null,
          priority: 4,
          energy: 1,
          dueDate: new Date("2026-12-13T05:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 5,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "growth" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
        {
          id: "t-soft",
          type: "task",
          title: "Việc mềm ưu tiên cao",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 4,
          energy: 1,
          dueDate: new Date("2026-12-13T06:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
        {
          id: "t-hard",
          type: "task",
          title: "Nộp thuế",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Kế toán",
          priority: 1,
          energy: 2,
          dueDate: new Date("2026-12-13T11:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 30,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "finance" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const res = await runSuggestNextTask(tools, {});

      expect(res.main).toMatchObject({
        id: "t-hard",
        hardDeadline: true,
        promisedTo: "Kế toán",
      });
      expect(res.light).toMatchObject({
        id: "t-soft",
        hardDeadline: false,
        promisedTo: null,
      });
    });
  });

  describe("unstickMe", () => {
    it("asks exactly one diagnostic question with 6 options and performs zero DB writes when reason is omitted", async () => {
      installInMemoryTasks([
        {
          id: "t-report",
          type: "task",
          title: "Viết báo cáo quý 4",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 2,
          energy: 2,
          dueDate: new Date("2026-12-10T09:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 60,
          rescheduleCount: 1,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const byQuery = await runUnstickMe(tools, { query: "BÁO CÁO" });

      expect(byQuery).toEqual({
        found: true,
        item: {
          id: "t-report",
          title: "Viết báo cáo quý 4",
          dueDate: "2026-12-10T09:00:00.000Z",
          durationMinutes: 60,
          rescheduleCount: 1,
          hardDeadline: false,
          promisedTo: null,
        },
        ask: {
          question: "Điều gì đang làm việc này khó bắt đầu?",
          options: expect.arrayContaining(
            STUCK_REASON_VALUES.map((reason) => ({
              reason,
              label: expect.any(String),
            })),
          ),
        },
      });
      if (byQuery.found && "ask" in byQuery) {
        expect(byQuery.ask?.options).toHaveLength(6);
      }
      expect("stillWorthIt" in byQuery).toBe(false);
      expect(mockDb.item.update).not.toHaveBeenCalled();

      const byId = await runUnstickMe(tools, { itemId: "t-report" });
      expect(byId).toEqual(byQuery);
      expect(mockDb.item.update).not.toHaveBeenCalled();
    });

    it("writes only lastSlipReason across all 6 causes and never modifies dates, status, or archives", async () => {
      const originalDue = new Date("2026-12-03T09:00:00.000Z");
      const originalScheduled = new Date("2026-12-11T09:00:00.000Z");
      const store = installInMemoryTasks([
        {
          id: "t-1",
          type: "task",
          title: "Hoàn thiện slide trình bày",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 2,
          energy: 2,
          dueDate: originalDue,
          scheduledAt: originalScheduled,
          durationMinutes: 45,
          rescheduleCount: 2,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
      ]);

      const expectedTimeboxes: Record<StuckReason, number> = {
        dont_know_start: 2,
        too_big: 2,
        fear_bad: 1,
        missing_info: 5,
        low_energy: 2,
        not_important: 1,
      };

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });

      for (const reason of STUCK_REASON_VALUES) {
        vi.clearAllMocks();
        const res = await runUnstickMe(tools, { itemId: "t-1", reason });

        expect(mockDb.item.update).toHaveBeenCalledTimes(1);
        expect(mockDb.item.update).toHaveBeenCalledWith({
          where: { id: "t-1" },
          data: { lastSlipReason: reason },
        });

        expect(res.found).toBe(true);
        if (!res.found || !("strategy" in res)) {
          throw new Error(`Expected strategy for reason ${reason}`);
        }
        expect(res.strategy.reason).toBe(reason);
        expect(res.strategy.timeboxMinutes).toBe(expectedTimeboxes[reason]);
        expect(res.strategy.instruction).toContain("Hoàn thiện slide trình bày");
        expect(res.strategy.ifThen.startsWith("Sau khi ")).toBe(true);
        expect(res.strategy.ifThen).toContain("Hoàn thiện slide trình bày");
        expect("stillWorthIt" in res).toBe(false);

        const stored = store.get("t-1")!;
        expect(stored.status).toBe("active");
        expect(stored.dueDate).toEqual(originalDue);
        expect(stored.scheduledAt).toEqual(originalScheduled);
        expect(stored.rescheduleCount).toBe(2);
        expect(stored.lastSlipReason).toBe(reason);
      }
    });

    it("flags stillWorthIt and asks if still worth doing when rescheduleCount >= 3", async () => {
      installInMemoryTasks([
        {
          id: "t-chronic",
          type: "task",
          title: "Sắp xếp lại tủ hồ sơ",
          status: "active",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 1,
          energy: 2,
          dueDate: new Date("2026-12-01T09:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 30,
          rescheduleCount: 7,
          lastSlipReason: null,
          domain: { key: "life" },
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const askFirst = await runUnstickMe(tools, { itemId: "t-chronic" });
      expect(askFirst.found).toBe(true);
      if (askFirst.found) {
        expect(askFirst.stillWorthIt).toBe(true);
      }

      const resolved = await runUnstickMe(tools, {
        itemId: "t-chronic",
        reason: "not_important",
      });
      expect(resolved.found).toBe(true);
      if (resolved.found && "strategy" in resolved) {
        expect(resolved.stillWorthIt).toBe(true);
        expect(resolved.strategy.instruction.endsWith("Việc này còn đáng làm không?")).toBe(true);
        expect(resolved.strategy.instruction).not.toMatch(/\b7\b/);
        expect(resolved.strategy.ifThen.startsWith("Sau khi ")).toBe(true);
        expect(resolved.strategy.ifThen).not.toContain("Việc này còn đáng làm không?");
      }
    });

    it("returns { found: false } for unknown IDs, unmatched queries, non-tasks, or non-open items", async () => {
      installInMemoryTasks([
        {
          id: "note-1",
          type: "note",
          title: "Ý tưởng sản phẩm",
          status: "active",
          commitment: "idea",
          hardDeadline: false,
          promisedTo: null,
          priority: 0,
          energy: 0,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: null,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: null,
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
        {
          id: "done-task",
          type: "task",
          title: "Việc đã xong",
          status: "done",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 1,
          energy: 1,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: null,
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
        {
          id: "archived-task",
          type: "task",
          title: "Việc đã lưu trữ",
          status: "archived",
          commitment: "commit",
          hardDeadline: false,
          promisedTo: null,
          priority: 1,
          energy: 1,
          dueDate: null,
          scheduledAt: null,
          durationMinutes: 10,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: null,
          updatedAt: new Date("2026-12-12T00:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const schema = tools.unstickMe.inputSchema as unknown as z.ZodType;
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.safeParse({ itemId: "   ", query: "" }).success).toBe(false);

      await expect(
        runUnstickMe(tools, { itemId: "missing-id", reason: "too_big" }),
      ).resolves.toEqual({ found: false });
      await expect(runUnstickMe(tools, { query: "không tồn tại" })).resolves.toEqual({
        found: false,
      });
      await expect(runUnstickMe(tools, { itemId: "note-1" })).resolves.toEqual({
        found: false,
      });
      await expect(runUnstickMe(tools, { itemId: "done-task" })).resolves.toEqual({
        found: false,
      });
      await expect(runUnstickMe(tools, { itemId: "archived-task" })).resolves.toEqual({
        found: false,
      });

      expect(mockDb.item.update).not.toHaveBeenCalled();
    });

    it("never leaks days-late counts or total backlog counts in Vietnamese strings", async () => {
      const backlog: StoredTaskItem[] = Array.from({ length: 13 }, (_, idx) => ({
        id: `t-${idx + 1}`,
        type: "task",
        title: `Nhiệm vụ ${idx + 1}`,
        status: "active",
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        priority: idx === 0 ? 4 : 1,
        energy: idx === 1 ? 1 : 2,
        dueDate: idx === 0 ? new Date("2026-12-03T09:00:00.000Z") : null, // 10 days ago
        scheduledAt: null,
        durationMinutes: idx === 1 ? 10 : 30,
        rescheduleCount: idx === 0 ? 7 : 0,
        lastSlipReason: null,
        domain: { key: "work" },
        updatedAt: new Date("2026-12-12T00:00:00.000Z"),
      }));
      installInMemoryTasks(backlog);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const texts: string[] = [];

      for (const energy of [undefined, 1, 2, 3] as const) {
        const res = await runSuggestNextTask(tools, energy === undefined ? {} : { energy });
        texts.push(res.note);
      }

      const askRes = await runUnstickMe(tools, { itemId: "t-1" });
      if (askRes.found && "ask" in askRes && askRes.ask) {
        texts.push(askRes.ask.question, ...askRes.ask.options.map((o) => o.label));
      }

      for (const reason of STUCK_REASON_VALUES) {
        const stratRes = await runUnstickMe(tools, { itemId: "t-1", reason });
        if (stratRes.found && "strategy" in stratRes && stratRes.strategy) {
          texts.push(stratRes.strategy.instruction);
        }
      }

      for (const text of texts) {
        expect(text).not.toMatch(/\b(10|13|7)\b/);
        expect(text.toLowerCase()).not.toMatch(/ngày trễ|quá hạn|việc tồn|tổng cộng/);
      }
    });

    it("surfaces hardDeadline/promisedTo and instructs telling promisedTo on not_important instead of silent drop", async () => {
      const store = installInMemoryTasks([
        {
          id: "t-promised",
          type: "task",
          title: "Gửi bản thiết kế",
          status: "active",
          commitment: "commit",
          hardDeadline: true,
          promisedTo: "Minh",
          priority: 3,
          energy: 2,
          dueDate: new Date("2026-12-13T10:00:00.000Z"),
          scheduledAt: null,
          durationMinutes: 30,
          rescheduleCount: 0,
          lastSlipReason: null,
          domain: { key: "work" },
          updatedAt: new Date("2026-12-13T01:00:00.000Z"),
        },
      ]);

      const tools = buildFocusTools({ timezone: "Asia/Ho_Chi_Minh" });
      const res = await runUnstickMe(tools, { itemId: "t-promised", reason: "not_important" });
      expect(res.found).toBe(true);
      if (!res.found || !("strategy" in res)) {
        throw new Error("Expected strategy");
      }
      expect(res.item).toMatchObject({
        id: "t-promised",
        hardDeadline: true,
        promisedTo: "Minh",
      });
      expect(res.strategy.instruction).toContain("Minh");
      expect(res.strategy.instruction).toContain("đừng im lặng bỏ qua");
      expect(res.strategy.instruction.toLowerCase()).not.toMatch(
        /ngày trễ|quá hạn|việc tồn|tổng cộng/,
      );
      expect(store.get("t-promised")?.status).toBe("active");
      expect(store.get("t-promised")?.lastSlipReason).toBe("not_important");
    });
  });
});
