import type { PendingAction, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { runManagerAgent } from "@/lib/ai/agent";
import { buildProposalCardBlocks } from "./blocks";
import { prepareSlackMediaInput } from "./files";
import { SLACK_INTENT_NOTES, slackChannelIntent } from "./channels";
import { postSlackMessage } from "./client";
import { postTransactionUndo } from "./transaction-undo";

// Posts the approve/reject card in the thread and records its message ts so the card can be updated on resolve.
export async function postProposalCard(
  proposal: PendingAction,
  channelId: string,
  threadTs: string,
): Promise<void> {
  const posted = await postSlackMessage({
    channel: channelId,
    threadTs,
    text: proposal.summary,
    blocks: buildProposalCardBlocks(proposal),
  });
  if (!posted?.ts) return;
  await db.pendingAction.update({
    where: { id: proposal.id },
    data: {
      channelRef: { channelId, messageTs: posted.ts, threadTs } as Prisma.InputJsonValue,
    },
  });
}

export async function runSlackAgentTurn(input: {
  channelId: string;
  threadTs: string;
  userMessage: string;
  files?: unknown;
}): Promise<void> {
  const { channelId, threadTs, userMessage, files } = input;
  const threadId = `slack-${channelId}-${threadTs}`;
  const channelNote = SLACK_INTENT_NOTES[slackChannelIntent(channelId) ?? "today"];

  try {
    const media = files ? await prepareSlackMediaInput(files, userMessage) : null;
    const result = await runManagerAgent({
      threadId,
      channel: "slack",
      userMessage: media?.userMessage ?? userMessage,
      channelRef: { channelId, threadTs },
      channelNote,
      ...(media?.attachments.length ? { attachments: media.attachments } : {}),
    });

    await postSlackMessage({
      channel: channelId,
      threadTs,
      text: result.reply,
    });

    for (const proposal of result.pendingActions) {
      await postProposalCard(proposal, channelId, threadTs);
    }
    await postTransactionUndo({
      channel: channelId,
      threadTs,
      transactions: result.loggedTransactions,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected assistant error";
    await postSlackMessage({
      channel: channelId,
      threadTs,
      text: `⚠️ Xin lỗi, mình gặp sự cố khi xử lý yêu cầu này: ${msg}`,
    }).catch(() => {});
  }
}
