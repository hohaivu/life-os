import { createFileRoute } from "@tanstack/react-router";
import type { Prisma } from "@prisma/client";
import { bad, ok } from "@/lib/api";
import { runInBackground } from "@/lib/background";
import { db } from "@/lib/db";
import { runManagerAgent } from "@/lib/ai/agent";
import { buildProposalCardBlocks } from "@/lib/slack/blocks";
import { postSlackMessage } from "@/lib/slack/client";
import { verifySlackSignature } from "@/lib/slack/verify";

interface SlackEventObject {
  type?: string;
  bot_id?: string;
  subtype?: string;
  user?: string;
  text?: string;
  channel?: string;
  thread_ts?: string;
  ts?: string;
}

interface SlackEventPayload {
  type?: string;
  challenge?: string;
  event?: SlackEventObject;
}

export const Route = createFileRoute("/api/slack/events")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (request.headers.get("x-slack-retry-num")) {
          return ok({ ok: true, ignored: "retry" });
        }

        const rawBody = await request.text();
        const valid = verifySlackSignature({
          signingSecret: process.env.SLACK_SIGNING_SECRET,
          rawBody,
          timestampHeader: request.headers.get("x-slack-request-timestamp"),
          signatureHeader: request.headers.get("x-slack-signature"),
        });

        if (!valid) {
          return bad("Invalid Slack signature", 401);
        }

        let body: SlackEventPayload;
        try {
          body = JSON.parse(rawBody) as SlackEventPayload;
        } catch {
          return bad("Invalid JSON payload", 400);
        }

        if (body.type === "url_verification") {
          return ok({ challenge: body.challenge });
        }

        if (body.type !== "event_callback" || !body.event || typeof body.event !== "object") {
          return ok({ ok: true });
        }

        const event = body.event;
        if (event.bot_id || (event.subtype && event.subtype !== "file_share")) {
          return ok({ ok: true });
        }

        if (event.type !== "message" && event.type !== "app_mention") {
          return ok({ ok: true });
        }

        const allowedUserId = process.env.SLACK_ALLOWED_USER_ID?.trim();
        const eventUser = typeof event.user === "string" ? event.user : "";
        if (!allowedUserId || eventUser !== allowedUserId) {
          return ok({
            ok: true,
            ignored: allowedUserId ? "unauthorized_user" : "allowed_user_not_configured",
          });
        }

        const rawText = typeof event.text === "string" ? event.text : "";
        const cleanedText = rawText.replace(/<@[A-Z0-9]+>/g, "").trim();
        if (!cleanedText) {
          return ok({ ok: true });
        }

        const channelId = typeof event.channel === "string" ? event.channel : "";
        const threadTs =
          typeof event.thread_ts === "string"
            ? event.thread_ts
            : typeof event.ts === "string"
              ? event.ts
              : "";
        if (!channelId || !threadTs) {
          return ok({ ok: true });
        }

        const threadId = `slack-${channelId}-${threadTs}`;

        runInBackground(async () => {
          try {
            const result = await runManagerAgent({
              threadId,
              channel: "slack",
              userMessage: cleanedText,
              channelRef: { channelId, threadTs },
            });

            await postSlackMessage({
              channel: channelId,
              threadTs,
              text: result.reply,
            });

            for (const proposal of result.pendingActions) {
              const blocks = buildProposalCardBlocks(proposal);
              const posted = await postSlackMessage({
                channel: channelId,
                threadTs,
                text: proposal.summary,
                blocks,
              });

              if (posted?.ts) {
                await db.pendingAction.update({
                  where: { id: proposal.id },
                  data: {
                    channelRef: {
                      channelId,
                      messageTs: posted.ts,
                      threadTs,
                    } as Prisma.InputJsonValue,
                  },
                });
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Unexpected assistant error";
            await postSlackMessage({
              channel: channelId,
              threadTs,
              text: `⚠️ Xin lỗi, mình gặp sự cố khi xử lý yêu cầu này: ${msg}`,
            }).catch(() => {});
          }
        });

        return ok({ ok: true });
      },
    },
  },
});
