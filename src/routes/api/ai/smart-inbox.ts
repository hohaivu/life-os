import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { loadDecryptedAiPreferences, resolveLanguageModel } from "@/lib/ai/provider";
import { suggestInboxTriage } from "@/lib/ai/smart-inbox";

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

        try {
          const { model } = await resolveLanguageModel(auth.userId, "cheap");
          const result = await suggestInboxTriage({ model, items: inboxItems, domains, projects });
          return ok({ suggestions: result, count: result.length });
        } catch (e) {
          const msg = e instanceof Error ? e.message : "AI processing failed";
          return ok({ suggestions: [], error: msg });
        }
      },
    },
  },
});
