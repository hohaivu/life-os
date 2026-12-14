import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Handler = (ctx: { request: Request }) => Promise<Response>;

const {
  mockRequireAuth,
  mockResolveLanguageModel,
  mockGenerateText,
  mockPostSlackMessage,
  mockGetSlackStatus,
} = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockResolveLanguageModel: vi.fn(),
  mockGenerateText: vi.fn(),
  mockPostSlackMessage: vi.fn(),
  mockGetSlackStatus: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mockRequireAuth }));
vi.mock("ai", () => ({ generateText: mockGenerateText }));
vi.mock("@/lib/ai/provider", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/provider")>("@/lib/ai/provider");
  return {
    AiConfigurationError: actual.AiConfigurationError,
    resolveLanguageModel: mockResolveLanguageModel,
  };
});
vi.mock("@/lib/slack/client", () => ({
  postSlackMessage: mockPostSlackMessage,
  getSlackStatus: mockGetSlackStatus,
}));

import { AiConfigurationError } from "@/lib/ai/provider";
import { Route as AiCheckRoute } from "@/routes/api/ai/check";
import { Route as SlackTestRoute } from "@/routes/api/slack/test";

function post(route: { options: { server?: unknown } }): Promise<Response> {
  const handler = (route.options.server as { handlers: { POST: Handler } }).handlers.POST;
  return handler({ request: new Request("http://localhost/x", { method: "POST" }) });
}

const SECRET_KEY = "sk-ant-secret-key-123";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAuth.mockResolvedValue({ userId: "user-1", twoFactorVerified: true, via: "session" });
});

describe("POST /api/ai/check", () => {
  it("returns ok with provider and model after one tiny capped call", async () => {
    mockResolveLanguageModel.mockResolvedValue({
      model: {},
      provider: "anthropic",
      modelId: "claude-x",
    });
    mockGenerateText.mockResolvedValue({ text: "OK" });

    const res = await post(AiCheckRoute);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, provider: "anthropic", model: "claude-x" });
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    // OpenAI Responses API rejects max_output_tokens below 16.
    expect(mockGenerateText.mock.calls[0][0].maxOutputTokens).toBeGreaterThanOrEqual(16);
    expect(mockGenerateText.mock.calls[0][0].abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("returns 200 ok:false with the configuration message", async () => {
    mockResolveLanguageModel.mockRejectedValue(new AiConfigurationError("No AI provider/API key"));

    const res = await post(AiCheckRoute);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, reason: "No AI provider/API key" });
  });

  it("returns 200 ok:false with a reason cut to 300 chars on a provider error, without the key", async () => {
    mockResolveLanguageModel.mockResolvedValue({ model: {}, provider: "anthropic", modelId: "m" });
    mockGenerateText.mockRejectedValue(
      new Error(`401 invalid x-api-key ${"x".repeat(400)} ${SECRET_KEY}`),
    );

    const res = await post(AiCheckRoute);
    const text = await res.text();
    expect(res.status).toBe(200);
    const body = JSON.parse(text) as { ok: boolean; reason: string };
    expect(body.ok).toBe(false);
    expect(body.reason).toHaveLength(300);
    expect(text).not.toContain(SECRET_KEY);
  });
});

describe("POST /api/slack/test", () => {
  it("returns ok:false with the missing items when Slack is not configured", async () => {
    mockGetSlackStatus.mockReturnValue({
      hasBotToken: false,
      hasSigningSecret: false,
      hasAllowedUser: false,
    });
    mockPostSlackMessage.mockResolvedValue(null);

    const res = await post(SlackTestRoute);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: false,
      hasBotToken: false,
      hasSigningSecret: false,
      hasAllowedUser: false,
    });
    expect(mockPostSlackMessage.mock.calls[0][0].channel).toBeUndefined();
  });

  it("returns ok:true when the message posts", async () => {
    mockGetSlackStatus.mockReturnValue({
      hasBotToken: true,
      hasSigningSecret: true,
      hasAllowedUser: true,
    });
    mockPostSlackMessage.mockResolvedValue({ ok: true, ts: "1.2", channel: "D1" });

    const res = await post(SlackTestRoute);
    expect(await res.json()).toMatchObject({ ok: true, hasBotToken: true });
  });

  it("returns ok:false (not 500) when Slack rejects the call", async () => {
    mockGetSlackStatus.mockReturnValue({
      hasBotToken: true,
      hasSigningSecret: true,
      hasAllowedUser: true,
    });
    mockPostSlackMessage.mockRejectedValue(new Error("invalid_auth"));

    const res = await post(SlackTestRoute);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, hasBotToken: true });
  });
});
