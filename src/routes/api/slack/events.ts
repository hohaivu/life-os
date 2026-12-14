import { createFileRoute } from "@tanstack/react-router";
import { bad, ok } from "@/lib/api";
import { runInBackground } from "@/lib/background";
import { runSlackAgentTurn } from "@/lib/slack/agent-turn";
import { slackChannelIntent } from "@/lib/slack/channels";
import { hasSlackMedia } from "@/lib/slack/files";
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
  files?: unknown;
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
        if (!cleanedText && !hasSlackMedia(event.files)) {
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

        // In a channel with message.channels subscribed, an @mention also arrives as a `message` event.
        if (event.type === "app_mention" && slackChannelIntent(channelId)) {
          return ok({ ok: true, ignored: "duplicate_mention" });
        }

        runInBackground(() =>
          runSlackAgentTurn({ channelId, threadTs, userMessage: cleanedText, files: event.files }),
        );

        return ok({ ok: true });
      },
    },
  },
});
