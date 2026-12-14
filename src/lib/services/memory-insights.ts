import { generateText, Output } from "ai";
import { z } from "zod";
import { AiConfigurationError, resolveLanguageModel } from "@/lib/ai/provider";
import { ADDRESS_FORM_KEY } from "@/lib/constants";
import { db } from "@/lib/db";
import { deleteExpiredMemories, observeMemory } from "@/lib/services/user-memory";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_INSIGHTS = 5;

// No length constraints in the schema: Anthropic's native structured output rejects them, so limits are applied below.
const insightsSchema = z.object({
  insights: z.array(z.object({ key: z.string(), category: z.string(), value: z.string() })),
});

const SYSTEM = `You study the owner's last 24 hours in a personal life-management app and return at most ${MAX_INSIGHTS} short behavioural patterns about how the owner works: timing, energy, what helps them start, recurring blockers.
Rules:
- Only return a pattern the given messages and slipped tasks support.
- When a pattern is the same as one in the existing memory list, reuse its key.
- Return an empty list when nothing is clear.
- No diagnosis, no judgement, and no facts the owner stated directly (the chat already saves those).
- key: short lowercase snake_case; category: one word such as energy, timing, blocker, start; value: one sentence.`;

function normalizeKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export type MemoryInsightsResult =
  | { ok: true; insights: number; expired: number }
  | { skipped: "no_new_data" | "ai_not_configured"; expired: number };

export async function runMemoryInsights(now: Date = new Date()): Promise<MemoryInsightsResult> {
  const expired = await deleteExpiredMemories(now);
  const window = { gte: new Date(now.getTime() - DAY_MS), lt: now };

  const [messages, slips] = await Promise.all([
    db.agentMessage.findMany({
      where: { role: "user", createdAt: window },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: { content: true, createdAt: true },
    }),
    db.item.findMany({
      where: { lastSlipReason: { not: null }, updatedAt: window },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: { title: true, lastSlipReason: true },
    }),
  ]);
  if (messages.length === 0 && slips.length === 0) return { skipped: "no_new_data", expired };

  let model;
  try {
    ({ model } = await resolveLanguageModel(undefined, "cheap"));
  } catch (err) {
    if (err instanceof AiConfigurationError) return { skipped: "ai_not_configured", expired };
    throw err;
  }

  // `gt`, not `gte`: a row expiring exactly now is no longer in use, so its key must not be offered for reuse.
  const existing = await db.userMemory.findMany({
    where: { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: { key: true, value: true, source: true },
  });

  const prompt = [
    `Existing memories:\n${existing.map((m) => `- ${m.key} (${m.source}): ${m.value}`).join("\n") || "none"}`,
    `Owner messages (newest first):\n${messages.map((m) => `- [${m.createdAt.toISOString()}] ${m.content.slice(0, 500)}`).join("\n") || "none"}`,
    `Slipped tasks:\n${slips.map((s) => `- ${s.title}: ${s.lastSlipReason}`).join("\n") || "none"}`,
  ].join("\n\n");

  const { output } = await generateText({
    model,
    system: SYSTEM,
    prompt,
    output: Output.object({ schema: insightsSchema }),
    abortSignal: AbortSignal.timeout(30_000),
    // The daily lock allows one model request per day; SDK retries would send up to three.
    maxRetries: 0,
  });

  const seen = new Set<string>();
  let insights = 0;
  for (const raw of output.insights.slice(0, MAX_INSIGHTS)) {
    const key = normalizeKey(raw.key).slice(0, 120);
    const category = raw.category.trim().slice(0, 60);
    const value = raw.value.trim().slice(0, 300);
    // address_form and slip:* keys are owned by the chat tool and the unstick flow.
    if (!key || !category || !value || key === ADDRESS_FORM_KEY || key.startsWith("slip:")) {
      continue;
    }
    // One response may name the same pattern twice ("late_start", "Late Start"); count it once.
    if (seen.has(key)) continue;
    seen.add(key);
    await observeMemory({ key, category, value, source: "inferred" }, now);
    insights++;
  }
  return { ok: true, insights, expired };
}
