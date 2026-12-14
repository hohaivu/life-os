import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createUserMemoryFake } from "./helpers/user-memory-fake-db";

const { fake, mockAgentMessages, mockItems, mockResolve } = vi.hoisted(() => ({
  fake: { current: null as unknown },
  mockAgentMessages: vi.fn(),
  mockItems: vi.fn(),
  mockResolve: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    agentMessage: { findMany: mockAgentMessages },
    item: { findMany: mockItems },
    get userMemory() {
      return (fake.current as ReturnType<typeof createUserMemoryFake>).userMemory;
    },
  },
}));

vi.mock("@/lib/ai/provider", async () => ({
  AiConfigurationError: (
    await vi.importActual<typeof import("@/lib/ai/provider")>("@/lib/ai/provider")
  ).AiConfigurationError,
  resolveLanguageModel: mockResolve,
}));

import { AiConfigurationError } from "@/lib/ai/provider";
import { runMemoryInsights } from "@/lib/services/memory-insights";
import { isMemoryInUse, observeMemory } from "@/lib/services/user-memory";

const NOW = new Date("2026-12-14T00:30:00.000Z");
const DAY = 86_400_000;
const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

function modelReturning(insights: unknown[]) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify({ insights }) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: USAGE,
      warnings: [],
    },
  });
}

let store: ReturnType<typeof createUserMemoryFake>;

beforeEach(() => {
  vi.clearAllMocks();
  store = createUserMemoryFake();
  fake.current = store;
  mockAgentMessages.mockResolvedValue([
    { content: "I only get going after lunch", createdAt: new Date(NOW.getTime() - 3600_000) },
  ]);
  mockItems.mockResolvedValue([]);
});

describe("runMemoryInsights", () => {
  it("skips without a model call when the last 24h has no messages and no slips", async () => {
    mockAgentMessages.mockResolvedValue([]);
    await expect(runMemoryInsights(NOW)).resolves.toEqual({ skipped: "no_new_data", expired: 0 });
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockAgentMessages.mock.calls[0][0].where.createdAt).toEqual({
      gte: new Date(NOW.getTime() - DAY),
      lt: NOW,
    });
  });

  it("skips when AI is not configured", async () => {
    mockResolve.mockRejectedValue(new AiConfigurationError("off"));
    await expect(runMemoryInsights(NOW)).resolves.toEqual({
      skipped: "ai_not_configured",
      expired: 0,
    });
  });

  it("records at most 5 insights as inferred observations on the cheap tier, dropping owned keys", async () => {
    const model = modelReturning([
      { key: "Starts After Lunch", category: "timing", value: "Starts deep work after lunch." },
      { key: "address_form", category: "style", value: "tớ – cậu" },
      { key: "slip:too_big", category: "slip_pattern", value: "Big" },
      ...["a", "b", "c", "d"].map((k) => ({ key: k, category: "c", value: "v" })),
    ]);
    mockResolve.mockResolvedValue({ model });

    await expect(runMemoryInsights(NOW)).resolves.toEqual({ ok: true, insights: 3, expired: 0 });
    expect(mockResolve).toHaveBeenCalledWith(undefined, "cheap");
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(store.rows.map((r) => r.key)).toEqual(["starts_after_lunch", "a", "b"]);
    expect(store.rows.every((r) => r.source === "inferred" && r.evidenceCount === 1)).toBe(true);
    // One inferred observation is not enough for the agent to use it.
    expect(store.rows.some((r) => isMemoryInUse(r, NOW))).toBe(false);
  });

  it("never changes an explicit memory and deletes only expired rows", async () => {
    await observeMemory(
      { key: "focus", category: "c", value: "mornings", source: "explicit" },
      NOW,
    );
    await observeMemory(
      { key: "old", category: "c", value: "v", source: "inferred" },
      new Date(NOW.getTime() - 91 * DAY),
    );
    mockResolve.mockResolvedValue({
      model: modelReturning([{ key: "focus", category: "c", value: "evenings" }]),
    });

    await expect(runMemoryInsights(NOW)).resolves.toEqual({ ok: true, insights: 1, expired: 1 });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      key: "focus",
      value: "mornings",
      source: "explicit",
      expiresAt: null,
      evidenceCount: 2,
    });
  });

  it("makes exactly one model attempt when the provider fails with a retryable error", async () => {
    let attempts = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        attempts++;
        throw new APICallError({
          message: "overloaded",
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode: 529,
          isRetryable: true,
        });
      },
    });
    mockResolve.mockResolvedValue({ model });

    await expect(runMemoryInsights(NOW)).rejects.toBeInstanceOf(APICallError);
    expect(attempts).toBe(1);
  });

  it("writes one observation for keys that normalize to the same key", async () => {
    mockResolve.mockResolvedValue({
      model: modelReturning(
        ["late_start", "Late Start", "late-start"].map((key) => ({
          key,
          category: "timing",
          value: "Starts late.",
        })),
      ),
    });

    await expect(runMemoryInsights(NOW)).resolves.toEqual({ ok: true, insights: 1, expired: 0 });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ key: "late_start", evidenceCount: 1 });
  });

  it("offers only unexpired memories for key reuse and deletes only rows expired before now", async () => {
    for (const [key, expiresAt] of [
      ["null_expiry", null],
      ["future_expiry", new Date(NOW.getTime() + 1)],
      ["equal_expiry", NOW],
      ["past_expiry", new Date(NOW.getTime() - 1)],
    ] as const) {
      const row = await observeMemory({ key, category: "c", value: "v", source: "inferred" }, NOW);
      store.rows.find((r) => r.id === row.id)!.expiresAt = expiresAt;
    }
    const model = modelReturning([]);
    mockResolve.mockResolvedValue({ model });

    await expect(runMemoryInsights(NOW)).resolves.toEqual({ ok: true, insights: 0, expired: 1 });
    expect(store.rows.map((r) => r.key).sort()).toEqual([
      "equal_expiry",
      "future_expiry",
      "null_expiry",
    ]);
    const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
    expect(prompt).toContain("null_expiry");
    expect(prompt).toContain("future_expiry");
    expect(prompt).not.toContain("equal_expiry");
  });
});
