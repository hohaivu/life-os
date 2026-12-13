import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockLoadStoredPrefs } = vi.hoisted(() => ({ mockLoadStoredPrefs: vi.fn() }));

vi.mock("@/lib/services/preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/preferences")>()),
  loadStoredPrefs: mockLoadStoredPrefs,
}));

import { AiConfigurationError, resolveLanguageModel } from "@/lib/ai/provider";
import { AI_PROVIDER_VALUES } from "@/lib/ai/models";
import { mergeStoredPrefs } from "@/lib/services/preferences";

const ENV_KEYS = [
  "AI_PROVIDER",
  "AI_MODEL",
  "AI_BASE_URL",
  "AI_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
];

function setPrefs(prefs: Record<string, unknown>) {
  mockLoadStoredPrefs.mockResolvedValue({
    aiEnabled: true,
    aiApiKey: "",
    aiBaseUrl: "",
    aiModel: "",
    ...prefs,
  });
}

describe("resolveLanguageModel model tiers", () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("anthropic without override uses Opus 5.5 main and Haiku 5.5 cheap", async () => {
    setPrefs({ aiProvider: "anthropic" });
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    expect((await resolveLanguageModel(undefined)).modelId).toBe("claude-opus-5-5");
    expect((await resolveLanguageModel(undefined, "cheap")).modelId).toBe("claude-haiku-5-5");
  });

  it("an aiModel override changes only the main tier", async () => {
    setPrefs({ aiProvider: "anthropic", aiModel: "claude-sonnet-5-5" });
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    expect((await resolveLanguageModel(undefined)).modelId).toBe("claude-sonnet-5-5");
    expect((await resolveLanguageModel(undefined, "cheap")).modelId).toBe("claude-haiku-5-5");
  });

  it("google without a model throws AiConfigurationError naming Settings → AI", async () => {
    setPrefs({ aiProvider: "google", aiApiKey: "AIza-test" });
    const error = await resolveLanguageModel(undefined).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiConfigurationError);
    expect((error as Error).message).toContain("Settings → AI");
  });

  it("openai-compatible uses the override for both tiers", async () => {
    setPrefs({
      aiProvider: "openai-compatible",
      aiBaseUrl: "http://localhost:1234/v1",
      aiModel: "llama-x",
    });
    expect((await resolveLanguageModel(undefined)).modelId).toBe("llama-x");
    expect((await resolveLanguageModel(undefined, "cheap")).modelId).toBe("llama-x");
  });

  it("default anthropic with no anthropic key still lets env pick the provider", async () => {
    setPrefs({ aiProvider: "anthropic" });
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("AI_MODEL", "some-openai-model");
    const resolved = await resolveLanguageModel(undefined);
    expect(resolved.provider).toBe("openai");
    expect(resolved.modelId).toBe("some-openai-model");
  });

  it("aiEnabled=false still throws", async () => {
    setPrefs({ aiProvider: "anthropic", aiEnabled: false, aiApiKey: "sk-ant-test" });
    await expect(resolveLanguageModel(undefined)).rejects.toBeInstanceOf(AiConfigurationError);
  });
});

describe("mergeStoredPrefs aiProvider", () => {
  it.each([
    ["z-ai-sdk", "anthropic"],
    ["garbage", "anthropic"],
    [undefined, "anthropic"],
    [42, "anthropic"],
    ["google", "google"],
    ["custom", "custom"],
  ])("stored %s reads as %s, idempotently", (stored, expected) => {
    const once = mergeStoredPrefs(JSON.stringify({ aiProvider: stored }));
    expect(once.aiProvider).toBe(expected);
    expect(AI_PROVIDER_VALUES).toContain(once.aiProvider);
    expect(mergeStoredPrefs(JSON.stringify(once))).toEqual(once);
  });
});
