import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { canonicalizeDomainKey } from "@/lib/services/pending-actions";
import type { SmartInboxSuggestion } from "@/types/life-os";

// No optional properties, so Anthropic's native structured output stays usable.
const triageSchema = z.object({
  suggestions: z.array(
    z.object({
      index: z.number().int(),
      type: z.string(),
      domainKey: z.string(),
      projectId: z.string().nullable(),
      reason: z.string(),
    }),
  ),
});

interface TriageItem {
  id: string;
  title: string;
  content?: string | null;
}

export async function suggestInboxTriage({
  model,
  items,
  domains,
  projects,
}: {
  model: LanguageModel;
  items: TriageItem[];
  domains: { id: string; key: string; name: string }[];
  projects: { id: string; name: string }[];
}): Promise<SmartInboxSuggestion[]> {
  const itemsText = items
    .map((i, idx) => `${idx + 1}. "${i.title}"${i.content ? ` — ${i.content.slice(0, 100)}` : ""}`)
    .join("\n");
  const domainsText = domains.map((d) => `${d.key} (${d.name})`).join(", ");
  const projectsText = projects.map((p) => `${p.id}: ${p.name}`).join(", ");

  const system = `You are a life organization assistant. For each inbox item, suggest the best type, domain, and project (if any).

Available types: task, note, journal, habit, event, finance, contact, idea, goal, document, bookmark, milestone, routine, symptom, medication, affirmation, vision
Available domains: ${domainsText}
Available projects: ${projectsText || "none"}
If no project fits, use null.

Return one suggestion per item: index (the item's number in the list), type, domainKey, projectId (or null), and a short reason.`;

  const result = await generateText({
    model,
    system,
    prompt: `Please categorize these ${items.length} inbox items:\n\n${itemsText}`,
    output: Output.object({ schema: triageSchema }),
  });

  return result.output.suggestions
    .map((s): SmartInboxSuggestion | null => {
      const item = items[s.index - 1];
      if (!item) return null;
      const canonicalKey = canonicalizeDomainKey(s.domainKey) ?? s.domainKey;
      const domain = domains.find((d) => d.key === canonicalKey);
      return {
        itemId: item.id,
        title: item.title,
        suggestedType: s.type || "task",
        suggestedDomainKey: canonicalKey,
        suggestedDomainId: domain?.id || null,
        suggestedProjectId: s.projectId,
        reason: s.reason,
      };
    })
    .filter((entry): entry is SmartInboxSuggestion => entry !== null);
}
