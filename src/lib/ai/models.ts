// Client-safe: the one place for AI provider values and built-in model IDs.
export const AI_PROVIDER_VALUES = [
  "google",
  "openai",
  "anthropic",
  "openai-compatible",
  "custom",
] as const;

export type AiProvider = (typeof AI_PROVIDER_VALUES)[number];

export type AiModelTier = "main" | "cheap";

// Only Anthropic gets built-in IDs: other providers retire models too often for safe defaults.
export const AI_DEFAULT_MODELS: Partial<Record<AiProvider, Record<AiModelTier, string>>> & {
  anthropic: Record<AiModelTier, string>;
} = {
  anthropic: { main: "claude-opus-5-5", cheap: "claude-haiku-5-5" },
};

export const DEFAULT_AI_PROVIDER = "anthropic" satisfies AiProvider;

export function isAiProvider(value: unknown): value is AiProvider {
  return AI_PROVIDER_VALUES.includes(value as AiProvider);
}
