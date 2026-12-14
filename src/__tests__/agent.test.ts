import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockDb, mockLoadDecryptedAiPreferences, mockResolveLanguageModel } = vi.hoisted(() => ({
  mockDb: {
    agentMessage: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    userMemory: {
      findMany: vi.fn(),
    },
    domain: {
      findUnique: vi.fn(),
    },
    item: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
  mockLoadDecryptedAiPreferences: vi.fn(),
  mockResolveLanguageModel: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/ai/provider", () => ({
  loadDecryptedAiPreferences: mockLoadDecryptedAiPreferences,
  resolveLanguageModel: mockResolveLanguageModel,
}));

import { runManagerAgent } from "@/lib/ai/agent";

type MockGenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const EMPTY_USAGE: MockGenerateResult["usage"] = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 5, reasoning: 0 },
};

function makeToolCallResult(
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
): MockGenerateResult {
  return {
    content: [
      {
        type: "tool-call",
        toolCallId,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    finishReason: { unified: "tool-calls", raw: "tool_calls" },
    usage: EMPTY_USAGE,
    warnings: [],
  };
}

function makeTextResult(text: string): MockGenerateResult {
  return {
    content: text ? [{ type: "text", text }] : [],
    finishReason: { unified: "stop", raw: "stop" },
    usage: EMPTY_USAGE,
    warnings: [],
  };
}

describe("runManagerAgent tool-error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadDecryptedAiPreferences.mockResolvedValue({
      aiEnabled: true,
      aiProvider: "openai",
      aiApiKey: "test-key",
      aiBaseUrl: "",
      aiModel: "mock-model",
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
    });
    mockDb.agentMessage.findMany.mockResolvedValue([]);
    mockDb.userMemory.findMany.mockResolvedValue([]);
    mockDb.agentMessage.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: "msg-1",
        ...data,
      }),
    );
    mockDb.item.findMany.mockResolvedValue([]);
    mockDb.domain.findUnique.mockImplementation(async ({ where }: { where: { key?: string } }) => {
      if (where.key === "work") return { id: "dom-work" };
      if (where.key === "life") return { id: "dom-life" };
      return null;
    });
  });

  it("surfaces unresolved domain tool-error on a textless step 5 stop instead of returning a success fallback", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallResult("tc-1", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-2", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-3", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-4", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-5", "manageHabit", {
          action: "update",
          habitId: "habit-1",
          domainKey: "growth",
        }),
      ],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    const result = await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Move habit to growth",
      userId: "user-1",
    });

    expect(result.reply).toContain("manageHabit");
    expect(result.reply).toContain("Unknown domain 'growth': no Domain row with that key");
    expect(result.reply).not.toContain("Mình đã cập nhật xong");
    expect(mockDb.item.update).not.toHaveBeenCalled();

    const assistantCreates = mockDb.agentMessage.create.mock.calls.filter(
      ([arg]) => (arg as { data: { role: string } }).data.role === "assistant",
    );
    expect(assistantCreates).toHaveLength(1);
    expect(assistantCreates[0][0].data.content).toBe(result.reply);
  });

  it("surfaces earlier tool-error when the model stops with an empty message instead of claiming success", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallResult("tc-1", "manageHabit", {
          action: "update",
          habitId: "habit-1",
          domainKey: "growth",
        }),
        makeTextResult(""),
      ],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    const result = await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Move habit to growth",
      userId: "user-1",
    });

    expect(result.reply).toContain("manageHabit");
    expect(result.reply).toContain("Unknown domain 'growth': no Domain row with that key");
    expect(result.reply).not.toContain("Mình đã cập nhật xong");
  });

  it("builds no-text fallback strictly from successful toolResults and preserves normal model text recovery", async () => {
    mockDb.item.findUnique.mockResolvedValue({
      id: "habit-1",
      type: "habit",
      title: "Walk",
      content: null,
      status: "active",
      domainId: "dom-life",
      projectId: null,
      metadata: null,
    });
    mockDb.item.update.mockResolvedValue({
      id: "habit-1",
      type: "habit",
      title: "Walk",
      content: null,
      status: "active",
      domainId: "dom-work",
      domain: { key: "work", name: "Công việc" },
      project: null,
      metadata: null,
    });

    const recoveredTextlessModel = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallResult("tc-1", "manageHabit", {
          action: "update",
          habitId: "habit-1",
          domainKey: "growth",
        }),
        makeToolCallResult("tc-2", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-3", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-4", "manageHabit", { action: "list" }),
        makeToolCallResult("tc-5", "manageHabit", {
          action: "update",
          habitId: "habit-1",
          domainKey: "work",
        }),
      ],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model: recoveredTextlessModel,
      provider: "openai",
      modelId: "mock-model",
    });

    const textlessRecovered = await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Update habit",
      userId: "user-1",
    });

    expect(textlessRecovered.toolCalls).toHaveLength(5);
    expect(textlessRecovered.reply).toBe(
      "Mình đã cập nhật xong (manageHabit, manageHabit, manageHabit, manageHabit).",
    );
    expect(textlessRecovered.reply).not.toContain("Unknown domain");

    const explicitReplyModel = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallResult("tc-1", "manageHabit", {
          action: "update",
          habitId: "habit-1",
          domainKey: "growth",
        }),
        makeTextResult("Domain growth chưa tồn tại."),
      ],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model: explicitReplyModel,
      provider: "openai",
      modelId: "mock-model",
    });

    const explicitReply = await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Update habit",
      userId: "user-1",
    });

    expect(explicitReply.reply).toBe("Domain growth chưa tồn tại.");
  });

  it("includes Safe-to-Spend, bill-split, BNPL, and mình–bạn rules in the system prompt", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [makeTextResult("Bạn còn khoảng 1.000.000 ₫ nhé.")],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Tháng này mình còn tiêu được bao nhiêu?",
      userId: "user-1",
    });

    expect(model.doGenerateCalls).toHaveLength(1);
    const systemPrompt = model.doGenerateCalls[0]?.prompt.find((m) => m.role === "system")?.content;
    expect(typeof systemPrompt).toBe("string");
    expect(systemPrompt).toContain("Bạn trả phần mình hay ứng cả bàn?");
    expect(systemPrompt).toContain('action: "repay"');
    expect(systemPrompt).toContain("balanceAsOf");
    expect(systemPrompt).not.toContain("tuyệt đối không tạo giao dịch");
    expect(systemPrompt).toContain("getSafeToSpend");
    expect(systemPrompt).toContain("manageSafeToSpendSetup");
    expect(systemPrompt).toContain("findFinanceTransactions");
    expect(systemPrompt).toContain("mình – bạn");
  });

  it("appends channelNote to the system prompt only when given", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [makeTextResult("Đã ghi."), makeTextResult("Ok.")],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    await runManagerAgent({
      threadId: "slack-C1-1",
      channel: "slack",
      userMessage: "mua sữa",
      channelNote: "Tin nhắn này đến từ kênh #dump.",
    });
    await runManagerAgent({ threadId: "web-main", channel: "web", userMessage: "chào" });

    const systemPrompts = model.doGenerateCalls.map(
      (call) => call.prompt.find((m) => m.role === "system")?.content,
    );
    expect(systemPrompts[0]).toContain("\n\nTin nhắn này đến từ kênh #dump.\n\nGhi nhớ dài hạn");
    expect(systemPrompts[1]).not.toContain("#dump");
    // The last rule is followed by one blank line, with no channel note between.
    expect(systemPrompts[1]).toMatch(/\.\n\nGhi nhớ dài hạn/);
  });

  it("sends an image attachment as a prompt part and stores only placeholder text", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [makeTextResult("Hóa đơn 45k.")] });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    await runManagerAgent({
      threadId: "slack-C1-1",
      channel: "slack",
      userMessage: "",
      attachments: [{ type: "file", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }],
    });

    const lastUser = model.doGenerateCalls[0]?.prompt.filter((m) => m.role === "user").at(-1);
    expect(lastUser?.content).toEqual([
      expect.objectContaining({ type: "file", mediaType: "image/png" }),
    ]);
    const userCreate = mockDb.agentMessage.create.mock.calls.find(
      ([arg]) => (arg as { data: { role: string } }).data.role === "user",
    );
    expect(userCreate?.[0].data.content).toBe("[đã gửi 1 ảnh]");
  });

  it("includes one-main-one-light & unstickMe prompt rules and runs suggestNextTask cleanly", async () => {
    mockDb.item.findMany.mockResolvedValueOnce([
      {
        id: "t-main",
        title: "Hoàn thành tài liệu API",
        dueDate: new Date("2026-12-13T10:00:00.000Z"),
        priority: 3,
        energy: 2,
        durationMinutes: 40,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "work" },
      },
      {
        id: "t-light",
        title: "Rà soát ghi chú nhanh",
        dueDate: null,
        priority: 1,
        energy: 1,
        durationMinutes: 10,
        rescheduleCount: 0,
        commitment: "commit",
        hardDeadline: false,
        promisedTo: null,
        domain: { key: "life" },
      },
    ]);

    const model = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallResult("tc-suggest", "suggestNextTask", {}),
        makeTextResult(
          "Việc chính hôm nay là **Hoàn thành tài liệu API**. Nếu hôm nay hơi đuối, bạn có thể làm **Rà soát ghi chú nhanh**.",
        ),
      ],
    });
    mockResolveLanguageModel.mockResolvedValue({
      model,
      provider: "openai",
      modelId: "mock-model",
    });

    const result = await runManagerAgent({
      threadId: "web-main",
      channel: "web",
      userMessage: "Giờ làm gì?",
      userId: "user-1",
    });

    expect(result.reply).toContain("Hoàn thành tài liệu API");
    expect(result.toolCalls).toEqual([{ name: "suggestNextTask", summary: undefined }]);

    const systemMessage = model.doGenerateCalls[0]?.prompt.find((m) => m.role === "system");
    expect(systemMessage).toBeDefined();
    expect(systemMessage?.content).toContain("suggestNextTask");
    expect(systemMessage?.content).toContain("unstickMe");
    expect(systemMessage?.content).toContain("1 việc chính và tối đa 1 phương án nhẹ");
    expect(systemMessage?.content).toContain("Không đếm số ngày trễ, không nêu tổng số việc tồn");
    expect(systemMessage?.content).toContain(
      "Luôn nêu hạn thật và người đã hứa khi nhắc tới việc đó",
    );
    expect(systemMessage?.content).toContain("proposeGuiltFreeReschedule");
    expect(systemMessage?.content).toContain(
      "Ghi nhanh mặc định là `idea`; chỉ đặt `commit` khi người dùng nói rõ sẽ làm.",
    );
    const content = String(systemMessage?.content);
    const ruleNumbers = [...content.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));
    // Rules 1–14 stay the ordered prefix; later waves may append rules after 14.
    expect(ruleNumbers.slice(0, 14)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    expect(content).toMatch(
      /^9\. \*\*Gỡ kẹt trì hoãn\*\*:.*`ifThen`.*không lưu, không nhắc lại\.$/m,
    );
  });

  describe("sleep protection context", () => {
    async function promptWith(bedtime: string | null) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-13T22:30:00+07:00"));
      mockLoadDecryptedAiPreferences.mockResolvedValue({
        aiEnabled: true,
        aiProvider: "openai",
        aiApiKey: "test-key",
        aiBaseUrl: "",
        aiModel: "mock-model",
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
        bedtime,
      });
      const model = new MockLanguageModelV4({ doGenerate: [makeTextResult("Ok nhé.")] });
      mockResolveLanguageModel.mockResolvedValue({ model, provider: "openai", modelId: "m" });
      try {
        await runManagerAgent({ threadId: "web-main", channel: "web", userMessage: "hi" });
      } finally {
        vi.useRealTimers();
      }
      return model.doGenerateCalls[0]?.prompt.find((m) => m.role === "system")?.content as string;
    }

    it("adds local time always and bedtime with phase only when set", async () => {
      const withBedtime = await promptWith("23:00");
      expect(withBedtime).toContain("- Giờ hiện tại: 22:30");
      expect(withBedtime).toContain("- Giờ đi ngủ: 23:00 (giai đoạn: windDown)");

      const withoutBedtime = await promptWith(null);
      expect(withoutBedtime).toContain("- Giờ hiện tại: 22:30");
      expect(withoutBedtime).not.toContain("- Giờ đi ngủ:");
    });

    it("appends rule 15 without renumbering rules 1-14", async () => {
      const prompt = await promptWith(null);
      const ruleNumbers = [...prompt.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));
      expect(ruleNumbers).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
      expect(prompt).toMatch(/^14\. \*\*Trả lời ngắn gọn/m);
      expect(prompt).toMatch(/^15\. \*\*Bảo vệ giấc ngủ\*\* \(chỉ khi có Giờ đi ngủ\)/m);
    });
  });
});
