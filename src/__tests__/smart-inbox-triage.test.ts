import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vite-plus/test";
import { suggestInboxTriage } from "@/lib/ai/smart-inbox";

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

describe("suggestInboxTriage", () => {
  it("maps structured suggestions, drops unknown indexes and canonicalizes domains", async () => {
    const output = {
      suggestions: [
        { index: 1, type: "task", domainKey: "work", projectId: "p1", reason: "Work item" },
        { index: 2, type: "", domainKey: "health", projectId: null, reason: "Legacy domain" },
        { index: 9, type: "note", domainKey: "life", projectId: null, reason: "No such item" },
      ],
    };
    const model = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify(output) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: USAGE,
        warnings: [],
      },
    });

    const suggestions = await suggestInboxTriage({
      model,
      items: [
        { id: "i1", title: "Ship report", content: null },
        { id: "i2", title: "Run 5k", content: "morning" },
      ],
      domains: [
        { id: "d-work", key: "work", name: "Work" },
        { id: "d-life", key: "life", name: "Life" },
      ],
      projects: [{ id: "p1", name: "Q4" }],
    });

    expect(model.doGenerateCalls[0]?.responseFormat?.type).toBe("json");
    expect(suggestions).toEqual([
      {
        itemId: "i1",
        title: "Ship report",
        suggestedType: "task",
        suggestedDomainKey: "work",
        suggestedDomainId: "d-work",
        suggestedProjectId: "p1",
        reason: "Work item",
      },
      {
        itemId: "i2",
        title: "Run 5k",
        suggestedType: "task",
        suggestedDomainKey: "life",
        suggestedDomainId: "d-life",
        suggestedProjectId: null,
        reason: "Legacy domain",
      },
    ]);
  });
});
