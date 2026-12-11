import { createFileRoute } from "@tanstack/react-router";
import { generateText } from "ai";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { aiChatCompletion, type AIPrefs } from "@/lib/ai-provider";
import { loadDecryptedAiPreferences, resolveLanguageModel } from "@/lib/ai/provider";
import { canonicalizeDomainKey } from "@/lib/services/pending-actions";
import type { SmartInboxSuggestion } from "@/types/life-os";

interface RawSmartInboxEntry {
  index?: number | string;
  type?: string;
  domainKey?: string;
  projectId?: string | null;
  reason?: string;
}

export const Route = createFileRoute("/api/ai/smart-inbox")({
  server: {
    handlers: {
      // POST /api/ai/smart-inbox — AI suggests type, domain, and project for inbox items
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const prefs = await loadDecryptedAiPreferences(auth.userId);
        if (!prefs.aiEnabled) {
          return ok({
            suggestions: [],
            error: "AI features are disabled. Enable them in Settings.",
          });
        }

        const inboxItems = await db.item.findMany({
          where: { status: "inbox" },
          take: 20,
        });

        if (inboxItems.length === 0) return ok({ suggestions: [], message: "Inbox is empty" });

        const domains = await db.domain.findMany();
        const projects = await db.project.findMany({ where: { status: "active" } });

        const itemsText = inboxItems
          .map(
            (i, idx) =>
              `${idx + 1}. "${i.title}"${i.content ? ` — ${i.content.slice(0, 100)}` : ""}`,
          )
          .join("\n");
        const domainsText = domains.map((d) => `${d.key} (${d.name})`).join(", ");
        const projectsText = projects.map((p) => `${p.id}: ${p.name}`).join(", ");

        const systemPrompt = `You are a life organization assistant. For each inbox item, suggest the best type, domain, and project (if any).

Available types: task, note, journal, habit, event, finance, contact, idea, goal, document, bookmark, milestone, routine, symptom, medication, affirmation, vision
Available domains: ${domainsText}
Available projects: ${projectsText || "none"}
If no project fits, use null.

Respond with ONLY a JSON array. Each element: { "index": number, "type": string, "domainKey": string, "projectId": string|null, "reason": string }`;

        const userPrompt = `Please categorize these ${inboxItems.length} inbox items:\n\n${itemsText}`;

        try {
          let responseText = "";
          const usesVercelSdk =
            prefs.aiProvider === "google" ||
            prefs.aiProvider === "openai" ||
            prefs.aiProvider === "anthropic" ||
            prefs.aiProvider === "openai-compatible" ||
            Boolean(
              process.env.AI_PROVIDER ||
              process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
              process.env.OPENAI_API_KEY ||
              process.env.ANTHROPIC_API_KEY,
            );

          if (usesVercelSdk && prefs.aiProvider !== "z-ai-sdk" && prefs.aiProvider !== "custom") {
            const { model } = await resolveLanguageModel(auth.userId);
            const result = await generateText({
              model,
              system: systemPrompt,
              prompt: userPrompt,
            });
            responseText = result.text;
          } else if (usesVercelSdk && !prefs.aiApiKey && !prefs.aiBaseUrl) {
            // No DB z-ai-sdk/custom overrides; use configured env Vercel AI SDK provider if available
            try {
              const { model } = await resolveLanguageModel(auth.userId);
              const result = await generateText({
                model,
                system: systemPrompt,
                prompt: userPrompt,
              });
              responseText = result.text;
            } catch {
              const legacyPrefs: AIPrefs = {
                aiEnabled: prefs.aiEnabled,
                aiProvider: prefs.aiProvider === "custom" ? "custom" : "z-ai-sdk",
                aiApiKey: prefs.aiApiKey,
                aiBaseUrl: prefs.aiBaseUrl,
                aiModel: prefs.aiModel,
              };
              responseText = await aiChatCompletion(legacyPrefs, [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
              ]);
            }
          } else {
            const legacyPrefs: AIPrefs = {
              aiEnabled: prefs.aiEnabled,
              aiProvider: prefs.aiProvider === "custom" ? "custom" : "z-ai-sdk",
              aiApiKey: prefs.aiApiKey,
              aiBaseUrl: prefs.aiBaseUrl,
              aiModel: prefs.aiModel,
            };
            responseText = await aiChatCompletion(legacyPrefs, [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ]);
          }

          let rawSuggestions: RawSmartInboxEntry[] = [];
          try {
            const jsonMatch = responseText.match(/\[[\s\S]*\]/);
            rawSuggestions = (
              jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(responseText)
            ) as RawSmartInboxEntry[];
          } catch {
            return ok({
              suggestions: [],
              error: "Failed to parse AI response",
              raw: responseText.slice(0, 200),
            });
          }

          const result: SmartInboxSuggestion[] = rawSuggestions
            .map((s): SmartInboxSuggestion | null => {
              const idx = typeof s.index === "number" ? s.index : Number(s.index);
              const item = inboxItems[idx - 1];
              if (!item) return null;
              const rawDomainKey = typeof s.domainKey === "string" ? s.domainKey : "";
              const canonicalKey = canonicalizeDomainKey(rawDomainKey) ?? rawDomainKey;
              const domain = domains.find((d) => d.key === canonicalKey);
              return {
                itemId: item.id,
                title: item.title,
                suggestedType: typeof s.type === "string" ? s.type : "task",
                suggestedDomainKey: canonicalKey,
                suggestedDomainId: domain?.id || null,
                suggestedProjectId: typeof s.projectId === "string" ? s.projectId : null,
                reason: typeof s.reason === "string" ? s.reason : "",
              };
            })
            .filter((entry): entry is SmartInboxSuggestion => entry !== null);

          return ok({ suggestions: result, count: result.length });
        } catch (e) {
          const msg = e instanceof Error ? e.message : "AI processing failed";
          return ok({ suggestions: [], error: msg });
        }
      },
    },
  },
});
