import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { getSlackStatus, postSlackMessage } from "@/lib/slack/client";

export const Route = createFileRoute("/api/slack/test")({
  server: {
    handlers: {
      // POST /api/slack/test — one confirmation line to the default channel; always 200 with the status.
      POST: withApiAuth(async () => {
        const result = await postSlackMessage({
          text: "Life OS is connected. This is your onboarding test message.",
        }).catch(() => null);
        return ok({ ...getSlackStatus(), ok: result !== null });
      }),
    },
  },
});
