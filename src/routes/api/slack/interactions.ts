import { createFileRoute } from "@tanstack/react-router";
import type { Prisma } from "@prisma/client";
import { bad, ok } from "@/lib/api";
import { runInBackground } from "@/lib/background";
import { db } from "@/lib/db";
import { loadDecryptedAiPreferences } from "@/lib/ai/provider";
import { getDayBoundsInTimezone, getEffectiveTimezone } from "@/lib/ai/timezone";
import {
  createPendingAction,
  PendingActionConflictError,
  PendingActionNotFoundError,
  resolvePendingAction,
} from "@/lib/services/pending-actions";
import { buildProposalCardBlocks } from "@/lib/slack/blocks";
import { postSlackMessage } from "@/lib/slack/client";
import { verifySlackSignature } from "@/lib/slack/verify";

interface SlackInteractionUser {
  id?: string;
  username?: string;
}

interface SlackInteractionAction {
  action_id?: string;
}

interface SlackInteractionPayload {
  user?: SlackInteractionUser;
  channel?: { id?: string };
  message?: { ts?: string; thread_ts?: string };
  actions?: SlackInteractionAction[];
}

const SLIP_REASON_LABELS: Record<string, string> = {
  too_big: "Đầu việc hơi lớn / chưa đủ rõ bước đầu",
  low_energy: "Năng lượng thấp / mệt",
  interrupted: "Bị gián đoạn ngoài dự kiến",
  forgot: "Quên hoặc chưa thấy nhắc đúng lúc",
};

export const Route = createFileRoute("/api/slack/interactions")({
  server: {
    handlers: {
      POST: async ({ request }) => {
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

        const params = new URLSearchParams(rawBody);
        const payloadStr = params.get("payload");
        if (!payloadStr) {
          return bad("Missing payload", 400);
        }

        let payload: SlackInteractionPayload;
        try {
          payload = JSON.parse(payloadStr) as SlackInteractionPayload;
        } catch {
          return bad("Invalid JSON payload", 400);
        }

        const slackUser = payload.user ?? {};
        const slackUserId = typeof slackUser.id === "string" ? slackUser.id : "";
        const allowedUserId = process.env.SLACK_ALLOWED_USER_ID?.trim();
        if (allowedUserId && slackUserId !== allowedUserId) {
          return ok({ ok: true, ignored: "unauthorized_user" });
        }

        const actions = Array.isArray(payload.actions) ? payload.actions : [];
        const channelId = String(payload.channel?.id || "");
        const message = payload.message ?? {};
        const messageTs = typeof message.ts === "string" ? message.ts : "";
        const threadTs = typeof message.thread_ts === "string" ? message.thread_ts : messageTs;
        const actor = `slack:${String(slackUser.username || slackUserId || "user")}`;

        runInBackground(async () => {
          for (const act of actions) {
            const actionId = typeof act.action_id === "string" ? act.action_id : "";
            if (!actionId) continue;

            const [prefix, arg] = actionId.split(":");
            try {
              if (prefix === "hitl_approve" && arg) {
                try {
                  const res = await resolvePendingAction(arg, {
                    decision: "approve",
                    resolvedBy: actor,
                  });
                  if (channelId && threadTs) {
                    const statusNote =
                      res.action.status === "failed"
                        ? `⚠️ Đã duyệt nhưng thực thi lỗi: ${res.action.error || "unknown"}`
                        : `✅ Đã duyệt và thực thi: *${res.action.summary}*`;
                    await postSlackMessage({ channel: channelId, threadTs, text: statusNote });
                  }
                } catch (err) {
                  if (err instanceof PendingActionConflictError && channelId && threadTs) {
                    await postSlackMessage({
                      channel: channelId,
                      threadTs,
                      text: `ℹ️ Đề xuất này đã được xử lý trước đó (${err.currentStatus}).`,
                    });
                  } else if (err instanceof PendingActionNotFoundError && channelId && threadTs) {
                    await postSlackMessage({
                      channel: channelId,
                      threadTs,
                      text: "⚠️ Không tìm thấy đề xuất này.",
                    });
                  }
                }
                continue;
              }

              if (prefix === "hitl_reject" && arg) {
                try {
                  const res = await resolvePendingAction(arg, {
                    decision: "reject",
                    resolvedBy: actor,
                  });
                  if (channelId && threadTs) {
                    await postSlackMessage({
                      channel: channelId,
                      threadTs,
                      text: `❌ Đã bỏ qua đề xuất: *${res.action.summary}*`,
                    });
                  }
                } catch (err) {
                  if (err instanceof PendingActionConflictError && channelId && threadTs) {
                    await postSlackMessage({
                      channel: channelId,
                      threadTs,
                      text: `ℹ️ Đề xuất này đã được xử lý trước đó (${err.currentStatus}).`,
                    });
                  }
                }
                continue;
              }

              if (prefix === "task_done" && arg) {
                const item = await db.item.update({
                  where: { id: arg },
                  data: { status: "done", completedAt: new Date() },
                });
                if (channelId && threadTs) {
                  await postSlackMessage({
                    channel: channelId,
                    threadTs,
                    text: `🎉 Tuyệt vời! Đã hoàn thành: *${item.title}*`,
                  });
                }
                continue;
              }

              if (prefix === "task_slip" && arg) {
                const item = await db.item.findUnique({ where: { id: arg } });
                if (!item) continue;

                const tomorrow = new Date(Date.now() + 86400_000);
                const tomorrowKey = tomorrow.toISOString().slice(0, 10);
                const proposal = await createPendingAction({
                  source: "slack",
                  channelRef: channelId ? { channelId, threadTs } : undefined,
                  actionType: "reschedule",
                  summary: `Dời nhẹ "${item.title}" sang ngày mai (${tomorrowKey})`,
                  payload: {
                    updates: [
                      {
                        itemId: item.id,
                        title: item.title,
                        dueDate: `${tomorrowKey}T09:00:00.000Z`,
                      },
                    ],
                  },
                });

                if (channelId && threadTs) {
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
                continue;
              }

              if (prefix === "mood_set" && arg) {
                const rating = Math.min(5, Math.max(1, Number(arg) || 3));
                const prefs = await loadDecryptedAiPreferences();
                const tz = getEffectiveTimezone(prefs.timezone);
                const { start, end, dateKey } = getDayBoundsInTimezone(new Date(), tz);

                const existingReview = await db.review.findFirst({
                  where: {
                    type: "daily",
                    date: { gte: start, lte: end },
                  },
                });

                if (existingReview) {
                  await db.review.update({
                    where: { id: existingReview.id },
                    data: { mood: rating },
                  });
                } else {
                  await db.review.create({
                    data: {
                      type: "daily",
                      date: new Date(`${dateKey}T12:00:00.000Z`),
                      status: "in_progress",
                      mood: rating,
                    },
                  });
                }

                if (channelId && threadTs) {
                  await postSlackMessage({
                    channel: channelId,
                    threadTs,
                    text: `💜 Đã ghi nhận tâm trạng hôm nay: *${rating}/5*. Cảm ơn bạn đã check-in!`,
                  });
                }
                continue;
              }

              if (prefix === "slip_reason" && arg) {
                const label = SLIP_REASON_LABELS[arg] || arg;
                await db.userMemory.upsert({
                  where: { key: "recent_slip_reason" },
                  update: { category: "slip_pattern", value: label },
                  create: { category: "slip_pattern", key: "recent_slip_reason", value: label },
                });

                if (channelId && threadTs) {
                  await postSlackMessage({
                    channel: channelId,
                    threadTs,
                    text: `🌿 Cảm ơn bạn đã chia sẻ (*${label}*). Không sao hết nhé — nhắn cho mình nếu bạn muốn cắt nhỏ việc đó thành bước 15 phút hoặc dời sang ngày mai!`,
                  });
                }
              }
            } catch (err) {
              console.error("[slack/interactions] action failed:", actionId, err);
            }
          }
        });

        return ok({ ok: true });
      },
    },
  },
});
