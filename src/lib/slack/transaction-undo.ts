import type { LoggedTransaction } from "@/lib/ai/finance-transaction-tools";
import { formatCurrency } from "@/lib/currency";
import type { SlackBlock } from "./blocks";
import { postSlackMessage } from "./client";

// One section per logged row with a neutral "Hoàn tác" button (`tx_undo:<id>`, no danger style).
export function buildTransactionUndoBlocks(txs: LoggedTransaction[]): SlackBlock[] {
  return txs.map((tx) => ({
    type: "section",
    text: { type: "mrkdwn", text: `${tx.category} · ${formatCurrency(tx.amount, tx.currency)}` },
    accessory: {
      type: "button",
      text: { type: "plain_text", text: "Hoàn tác", emoji: true },
      action_id: `tx_undo:${tx.id}`,
      value: tx.id,
    },
  }));
}

export async function postTransactionUndo(input: {
  channel: string;
  threadTs: string;
  transactions: LoggedTransaction[];
}): Promise<void> {
  if (input.transactions.length === 0) return;
  await postSlackMessage({
    channel: input.channel,
    threadTs: input.threadTs,
    text: `Đã ghi ${input.transactions.length} giao dịch`,
    blocks: buildTransactionUndoBlocks(input.transactions),
  });
}
