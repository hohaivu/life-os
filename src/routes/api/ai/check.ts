import { createFileRoute } from "@tanstack/react-router";
import { generateText } from "ai";
import { ok } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { AiConfigurationError, resolveLanguageModel } from "@/lib/ai/provider";

export const Route = createFileRoute("/api/ai/check")({
  server: {
    handlers: {
      // POST /api/ai/check — one tiny call to prove the configured provider answers; always 200.
      POST: withApiAuth(async ({ auth }) => {
        try {
          const { model, provider, modelId } = await resolveLanguageModel(auth.userId);
          await generateText({
            model,
            prompt: "Reply with OK.",
            // OpenAI Responses API rejects max_output_tokens below 16.
            maxOutputTokens: 16,
            abortSignal: AbortSignal.timeout(15_000),
          });
          return ok({ ok: true, provider, model: modelId });
        } catch (err) {
          if (err instanceof AiConfigurationError) {
            return ok({ ok: false, reason: err.message });
          }
          const reason = err instanceof Error ? err.message : "AI check failed";
          return ok({ ok: false, reason: reason.slice(0, 300) });
        }
      }),
    },
  },
});
