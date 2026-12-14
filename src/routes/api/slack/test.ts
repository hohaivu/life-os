import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { getSlackStatus, postSlackMessage } from "@/lib/slack/client";

export const Route = createFileRoute("/api/slack/test")({
  server: {
    handlers: {
      // POST /api/slack/test — one confirmation line to the default channel; always 200.
      POST: withApiAuth(async () => {
        const status = getSlackStatus();
        const missing = [
          !status.hasBotToken && "botToken",
          !status.hasAllowedUser && "allowedUser",
        ].filter((m): m is string => Boolean(m));
        const result = await postSlackMessage({
          text: "Life OS is connected. This is your onboarding test message.",
        }).catch(() => null);
        return ok({ ok: result !== null, missing });
      }),
    },
  },
});
