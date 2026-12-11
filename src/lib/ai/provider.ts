import type { LanguageModel } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";

export type SupportedProvider =
  | "google"
  | "openai"
  | "anthropic"
  | "openai-compatible"
  | "z-ai-sdk"
  | "custom";

export interface StoredAiPreferences {
  aiEnabled: boolean;
  aiSmartInbox?: boolean;
  aiProvider: SupportedProvider;
  aiApiKey: string;
  aiBaseUrl: string;
  aiModel: string;
  currency: "VND" | "USD";
  timezone?: string;
}

export interface ResolvedLanguageModel {
  model: LanguageModel;
  provider: "google" | "openai" | "anthropic" | "openai-compatible";
  modelId: string;
}

const DEFAULT_STORED_PREFS: StoredAiPreferences = {
  aiEnabled: true,
  aiSmartInbox: true,
  aiProvider: "z-ai-sdk",
  aiApiKey: "",
  aiBaseUrl: "",
  aiModel: "",
  currency: "VND",
};

const DEFAULT_MODELS: Record<"google" | "openai" | "anthropic" | "openai-compatible", string> = {
  google: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
  "openai-compatible": "gpt-4o-mini",
};

export class AiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigurationError";
  }
}

async function resolveTargetUserId(userId?: string): Promise<string | null> {
  if (userId && userId !== "api-token") {
    return userId;
  }
  const primaryUser = await db.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return primaryUser?.id ?? null;
}

export async function loadDecryptedAiPreferences(userId?: string): Promise<StoredAiPreferences> {
  const targetUserId = await resolveTargetUserId(userId);
  const setting = targetUserId
    ? await db.setting.findUnique({ where: { id: `prefs-${targetUserId}` } })
    : null;

  let parsed: Partial<StoredAiPreferences> = {};
  if (setting?.value) {
    try {
      parsed = JSON.parse(setting.value) as Partial<StoredAiPreferences>;
    } catch {
      parsed = {};
    }
  }

  const merged: StoredAiPreferences = {
    ...DEFAULT_STORED_PREFS,
    ...parsed,
  };

  if (merged.aiApiKey) {
    try {
      merged.aiApiKey = decryptSecret(merged.aiApiKey);
    } catch {
      // Leave empty if decryption fails (e.g. rotated APP_ENCRYPTION_KEY) so env fallback still works
      merged.aiApiKey = "";
    }
  }

  return merged;
}

function inferEnvProvider(): "google" | "openai" | "anthropic" | "openai-compatible" | null {
  const envProvider = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (envProvider === "google" || envProvider === "openai" || envProvider === "anthropic") {
    return envProvider;
  }
  if (envProvider === "openai-compatible" || envProvider === "custom") {
    return "openai-compatible";
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) return "google";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  if (process.env.ANTHROPIC_API_KEY?.trim()) return "anthropic";
  if (process.env.AI_BASE_URL?.trim() || process.env.AI_API_KEY?.trim()) return "openai-compatible";
  return null;
}

function normalizeProvider(
  prefs: StoredAiPreferences,
): "google" | "openai" | "anthropic" | "openai-compatible" | null {
  const dbProvider = prefs.aiProvider;
  const hasDbKeyOrUrl = Boolean(prefs.aiApiKey?.trim() || prefs.aiBaseUrl?.trim());

  if (dbProvider === "google" || dbProvider === "openai" || dbProvider === "anthropic") {
    return dbProvider;
  }
  if (dbProvider === "openai-compatible") {
    return "openai-compatible";
  }
  if (dbProvider === "custom" && hasDbKeyOrUrl) {
    return "openai-compatible";
  }

  // When DB still has default z-ai-sdk (or unconfigured custom), allow env vars to drive Vercel SDK
  return inferEnvProvider();
}

function resolveApiKey(
  provider: "google" | "openai" | "anthropic" | "openai-compatible",
  prefs: StoredAiPreferences,
): string {
  const dbKey = prefs.aiApiKey?.trim();
  if (dbKey) return dbKey;

  switch (provider) {
    case "google":
      return (
        process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || process.env.AI_API_KEY?.trim() || ""
      );
    case "openai":
      return process.env.OPENAI_API_KEY?.trim() || process.env.AI_API_KEY?.trim() || "";
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY?.trim() || process.env.AI_API_KEY?.trim() || "";
    case "openai-compatible":
      return process.env.AI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
  }
}

export async function resolveLanguageModel(userId?: string): Promise<ResolvedLanguageModel> {
  const prefs = await loadDecryptedAiPreferences(userId);
  if (prefs.aiEnabled === false) {
    throw new AiConfigurationError(
      "AI features are disabled in Settings. Enable AI Assistant in Settings to continue. / Tính năng AI đang bị tắt trong Cài đặt. Vui lòng bật lại để tiếp tục.",
    );
  }

  const provider = normalizeProvider(prefs);
  if (!provider) {
    throw new AiConfigurationError(
      "No AI provider/API key is configured. Please set Google Gemini, OpenAI, Anthropic, or OpenAI-compatible API key in Settings (or GOOGLE_GENERATIVE_AI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / AI_API_KEY env vars). / Chưa cấu hình AI provider hoặc API key. Vui lòng thêm API key trong Cài đặt hoặc biến môi trường.",
    );
  }

  const apiKey = resolveApiKey(provider, prefs);
  const baseURL = prefs.aiBaseUrl?.trim() || process.env.AI_BASE_URL?.trim() || undefined;
  const modelId = prefs.aiModel?.trim() || process.env.AI_MODEL?.trim() || DEFAULT_MODELS[provider];

  if (!apiKey && !(provider === "openai-compatible" && baseURL)) {
    throw new AiConfigurationError(
      `Missing API key for provider "${provider}". Add it in Settings → AI Assistant or set the corresponding environment variable. / Thiếu API key cho provider "${provider}". Vui lòng nhập trong Cài đặt → Trợ lý AI hoặc biến môi trường.`,
    );
  }

  switch (provider) {
    case "google": {
      const google = createGoogleGenerativeAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
      });
      return { model: google(modelId), provider, modelId };
    }
    case "openai": {
      const openai = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
      });
      return { model: openai(modelId), provider, modelId };
    }
    case "anthropic": {
      const anthropic = createAnthropic({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
      });
      return { model: anthropic(modelId), provider, modelId };
    }
    case "openai-compatible": {
      const resolvedBaseUrl = baseURL || "https://api.openai.com/v1";
      const compat = createOpenAICompatible({
        name: "openai-compatible",
        baseURL: resolvedBaseUrl,
        apiKey: apiKey || "no-key",
      });
      return { model: compat(modelId), provider, modelId };
    }
  }
}
