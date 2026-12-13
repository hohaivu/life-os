import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { runManagerAgent } from "@/lib/ai/agent";
import { buildProposalCardBlocks } from "./blocks";
import { SLACK_INTENT_NOTES, slackChannelIntent } from "./channels";
import { postSlackMessage } from "./client";

export async function runSlackAgentTurn(input: {
  channelId: string;
  threadTs: string;
  userMessage: string;
}): Promise<void> {
  const { channelId, threadTs, userMessage } = input;
  const threadId = `slack-${channelId}-${threadTs}`;
  const channelNote = SLACK_INTENT_NOTES[slackChannelIntent(channelId) ?? "today"];

  try {
    const result = await runManagerAgent({
      threadId,
      channel: "slack",
      userMessage,
      channelRef: { channelId, threadTs },
      channelNote,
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
}
