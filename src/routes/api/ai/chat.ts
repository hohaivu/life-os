import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { aiChatSchema } from "@/lib/validators";
import { runManagerAgent } from "@/lib/ai/agent";
import { AiConfigurationError } from "@/lib/ai/provider";
import { pendingActionListWhere } from "@/lib/services/pending-actions";

export const Route = createFileRoute("/api/ai/chat")({
  server: {
    handlers: {
      // GET /api/ai/chat?threadId=web-main
      GET: withApiAuth(async ({ request }) => {
        const threadId = getSearchParams(request).get("threadId")?.trim() || "web-main";

        const [recentDesc, pendingActions] = await Promise.all([
          db.agentMessage.findMany({
            where: { threadId },
            orderBy: { createdAt: "desc" },
            take: 60,
          }),
          db.pendingAction.findMany({
            where: pendingActionListWhere("pending"),
            orderBy: { createdAt: "desc" },
            take: 30,
          }),
        ]);

        return ok({
          messages: recentDesc.slice().reverse(),
          pendingActions,
        });
      }),

      // POST /api/ai/chat
      POST: withApiAuth(async ({ request, auth }) => {
        const parsed = await parseValidatedBody(request, aiChatSchema, "Invalid chat payload");
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const threadId = parsed.data.threadId || "web-main";

        try {
          const result = await runManagerAgent({
            threadId,
            channel: "web",
            userMessage: parsed.data.message,
            userId: auth.userId,
          });

          return ok({
            reply: result.reply,
            pendingActions: result.pendingActions,
            toolCalls: result.toolCalls,
          });
        } catch (err) {
          if (err instanceof AiConfigurationError) {
            return bad(err.message, 400);
          }
          const msg = err instanceof Error ? err.message : "AI agent error";
          return bad(msg, 500);
        }
      }),
    },
  },
});
