import type { ChatPostMessageArguments } from "@slack/web-api";
import type { Prisma } from "@prisma/client";
import { formatCurrency } from "@/lib/currency";
import type { PendingActionPayload, PendingActionPayloadEntry } from "@/types/life-os";

export type SlackBlock = NonNullable<
  Extract<ChatPostMessageArguments, { blocks?: object }>["blocks"]
>[number];

export function getAppBaseUrl(): string {
  const explicit = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  // Not VERCEL_URL: it is the per-deployment URL behind Deployment Protection; the production domain is stable.
  const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
  if (productionHost) return `https://${productionHost}`;
  return "http://localhost:3000";
}

function truncate(text: string, max = 2800): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function buildDashboardActionUrl(baseUrl: string, actionId: string): string {
  return `${baseUrl}/app?view=dashboard&action=${encodeURIComponent(actionId)}`;
}

function buildMoodActionsBlock(labelPrefix: string): SlackBlock {
  return {
    type: "actions",
    elements: [1, 2, 3, 4, 5].map((score) => ({
      type: "button" as const,
      text: { type: "plain_text" as const, text: `${labelPrefix} ${score}/5`, emoji: true },
      action_id: `mood_set:${score}`,
      value: String(score),
    })),
  };
}

const ENERGY_LABELS = ["🪫 Đuối", "🙂 Vừa", "⚡ Sung"];

function buildEnergyBlocks(): SlackBlock[] {
  return [
    { type: "section", text: { type: "mrkdwn", text: "Năng lượng sáng nay? _(tuỳ chọn)_" } },
    {
      type: "actions",
      elements: ENERGY_LABELS.map((label, i) => ({
        type: "button" as const,
        text: { type: "plain_text" as const, text: label, emoji: true },
        action_id: `energy_pick:${i + 1}`,
        value: String(i + 1),
      })),
    },
  ];
}

const REMINDER_SECTION_HEADER = "*⏰ Nhắc hôm nay:*";
const REMINDER_SECTION_MAX_LENGTH = 2800;

function buildReminderSectionBlocks(
  reminders: { title: string; timeLabel: string }[],
  maxLength = REMINDER_SECTION_MAX_LENGTH,
): SlackBlock[] {
  if (reminders.length === 0) return [];

  const chunks: string[] = [];
  const firstLineMax = maxLength - REMINDER_SECTION_HEADER.length - 1;
  let current = `${REMINDER_SECTION_HEADER}\n${truncate(`• ${reminders[0].timeLabel} — ${reminders[0].title}`, firstLineMax)}`;

  for (const reminder of reminders.slice(1)) {
    const line = truncate(`• ${reminder.timeLabel} — ${reminder.title}`, maxLength);
    if (current.length + 1 + line.length <= maxLength) {
      current = `${current}\n${line}`;
    } else {
      chunks.push(current);
      current = line;
    }
  }
  chunks.push(current);

  return chunks.map((text) => ({
    type: "section",
    text: { type: "mrkdwn", text },
  }));
}

const ACTION_TYPE_LABELS: Record<string, string> = {
  decompose_goal: "Chia nhỏ mục tiêu",
  time_block: "Sắp xếp Time-Block",
  reschedule: "Dời lịch nhẹ nhàng",
  budget_update: "Cập nhật ngân sách",
  batch_create: "Tạo hàng loạt",
};

function toPayloadEntry(entry: PendingActionPayloadEntry | string): PendingActionPayloadEntry {
  return typeof entry === "string" ? { title: entry } : entry;
}

function formatProposalPreview(
  actionType: string,
  payload: PendingActionPayload | Prisma.JsonValue,
): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
  const p = payload as PendingActionPayload;

  if (actionType === "decompose_goal") {
    const goalTitle = String(p.goalTitle || p.projectName || p.title || "Dự án mới");
    const tasks = Array.isArray(p.tasks) ? p.tasks : [];
    const lines = tasks.slice(0, 6).map((t, idx) => {
      const task = toPayloadEntry(t);
      const mins = task.durationMinutes ? ` (${task.durationMinutes}m)` : "";
      return `${idx + 1}. ${String(task.title || "Bước nhỏ")}${mins}`;
    });
    if (tasks.length > 6) lines.push(`_…và ${tasks.length - 6} bước khác_`);
    return `*Dự án:* ${goalTitle}\n${lines.join("\n")}`;
  }

  if (actionType === "time_block") {
    const blocks = Array.isArray(p.blocks) ? p.blocks : [];
    const lines = blocks.slice(0, 6).map((b) => {
      const blk = toPayloadEntry(b);
      const start = String(blk.timeBlockStart || "").slice(11, 16);
      const end = String(blk.timeBlockEnd || "").slice(11, 16);
      const range = start && end ? `${start}–${end}` : `${blk.durationMinutes || 25}m`;
      return `• *${range}*: ${String(blk.title || "Focus block")}`;
    });
    return lines.join("\n");
  }

  if (actionType === "reschedule") {
    const updates = Array.isArray(p.updates) ? p.updates : [];
    const reason = p.slipReason ? `\n_Lý do ghi nhận:_ ${String(p.slipReason)}` : "";
    const lines = updates.slice(0, 6).map((u) => {
      const upd = toPayloadEntry(u);
      const target = String(upd.dueDate || upd.scheduledAt || upd.timeBlockStart || "").slice(
        0,
        10,
      );
      return `• ${String(upd.title || upd.itemId)} → *${target || "ngày tới"}*`;
    });
    return `${lines.join("\n")}${reason}`;
  }

  if (actionType === "budget_update") {
    const month = String(p.month || "");
    const category = String(p.category || "");
    const currency = String(p.currency || "VND");
    const limit = formatCurrency(Number(p.limitAmount || 0), currency);
    return `• Tháng *${month}* | Danh mục *${category}* → *${limit}*`;
  }

  if (actionType === "batch_create") {
    const items = Array.isArray(p.items) ? p.items : [];
    return items
      .slice(0, 6)
      .map((i) => `• ${String(toPayloadEntry(i).title || "Item")}`)
      .join("\n");
  }

  return "";
}

export function buildProposalCardBlocks(
  action: {
    id: string;
    actionType: string;
    summary: string;
    payload: PendingActionPayload | Prisma.JsonValue;
  },
  appBaseUrl = getAppBaseUrl(),
): SlackBlock[] {
  const label = ACTION_TYPE_LABELS[action.actionType] ?? action.actionType;
  const preview = formatProposalPreview(action.actionType, action.payload);
  const actionUrl = buildDashboardActionUrl(appBaseUrl, action.id);

  const blocks: SlackBlock[] = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: truncate(
          `*🔔 Đề xuất cần bạn duyệt — ${label}*\n${action.summary}${preview ? `\n\n${preview}` : ""}`,
        ),
      },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Duyệt & Thực thi", emoji: true },
          style: "primary",
          action_id: `hitl_approve:${action.id}`,
          value: action.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Bỏ qua", emoji: true },
          style: "danger",
          action_id: `hitl_reject:${action.id}`,
          value: action.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Mở trên Web", emoji: true },
          url: actionUrl,
          action_id: `hitl_open:${action.id}`,
        },
      ],
    },
  ];

  return blocks;
}

export function buildResolvedProposalBlocks(input: {
  actionId: string;
  summary: string;
  status: string;
  resolvedBy?: string | null;
  error?: string | null;
  appBaseUrl?: string;
}): SlackBlock[] {
  const baseUrl = input.appBaseUrl ?? getAppBaseUrl();
  const actionUrl = buildDashboardActionUrl(baseUrl, input.actionId);

  const statusLine =
    input.status === "executed" || input.status === "approved"
      ? "✅ *Đã duyệt & thực thi*"
      : input.status === "rejected"
        ? "❌ *Đã bỏ qua*"
        : "⚠️ *Thực thi gặp lỗi*";

  const byText = input.resolvedBy ? ` bởi \`${input.resolvedBy}\`` : "";
  const errText = input.error ? `\n_Chi tiết lỗi:_ ${input.error}` : "";

  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: truncate(`${statusLine}${byText}\n${input.summary}${errText}`),
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `<${actionUrl}|Xem trong Life OS>`,
        },
      ],
    },
  ];
}

export function buildMorningBriefingBlocks(input: {
  dateLabel: string;
  tasks: { id: string; title: string; durationMinutes?: number | null }[];
  reminders?: { title: string; timeLabel: string }[];
  overdueTasks: { id: string; title: string }[];
  habits: { id: string; title: string; doneToday: boolean }[];
  cashflowNote?: string;
  pendingActions?: { id: string; summary: string }[];
  appBaseUrl?: string;
}): SlackBlock[] {
  const baseUrl = input.appBaseUrl ?? getAppBaseUrl();
  const blocks: SlackBlock[] = [
    {
      type: "header",
      text: { type: "plain_text", text: `☀️ Chào buổi sáng — ${input.dateLabel}`, emoji: true },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "Bắt đầu nhẹ nhàng nhé — chỉ cần chọn *1-2 việc nhỏ* (15–30 phút) để lấy đà hôm nay.",
      },
    },
  ];

  if (input.tasks.length > 0) {
    const taskLines = input.tasks
      .slice(0, 5)
      .map((t) => `• ${t.title}${t.durationMinutes ? ` _(${t.durationMinutes}m)_` : ""}`)
      .join("\n");
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*🎯 Việc hôm nay:*\n${taskLines}` },
    });

    const firstTask = input.tasks[0];
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          text: {
            type: "plain_text",
            text: `✓ Xong: ${firstTask.title.slice(0, 28)}`,
            emoji: true,
          },
          style: "primary",
          action_id: `task_done:${firstTask.id}`,
          value: firstTask.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Dời nhẹ", emoji: true },
          action_id: `task_slip:${firstTask.id}`,
          value: firstTask.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "🧗 Gỡ kẹt", emoji: true },
          action_id: `unstick_me:${firstTask.id}`,
          value: firstTask.id,
        },
      ],
    });
  } else {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*🎯 Việc hôm nay:* Trống — nhắn cho mình nếu bạn muốn lên lịch 1-2 bước nhỏ nhé!",
      },
    });
  }
  blocks.push(...buildEnergyBlocks());

  if (input.reminders && input.reminders.length > 0) {
    blocks.push(...buildReminderSectionBlocks(input.reminders));
  }

  if (input.overdueTasks.length > 0) {
    const overdueList = input.overdueTasks
      .slice(0, 3)
      .map((t) => `• ${t.title}`)
      .join("\n");
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*🌱 Việc cũ chưa xong (${input.overdueTasks.length}):*\n${overdueList}\n_Không sao cả — khi nào sẵn sàng mình giúp sắp lại gọn gàng nhé._`,
      },
    });
  }

  if (input.habits.length > 0) {
    const habitLine = input.habits
      .slice(0, 5)
      .map((h) => `${h.doneToday ? "✅" : "▫️"} ${h.title}`)
      .join("  ");
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*🌿 Thói quen:* ${habitLine}` },
    });
  }

  if (input.cashflowNote) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*💰 Tài chính tháng này:* ${input.cashflowNote}` },
    });
  }

  if (input.pendingActions && input.pendingActions.length > 0) {
    const actionLink = buildDashboardActionUrl(baseUrl, input.pendingActions[0].id);
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `🔔 Có *${input.pendingActions.length}* đề xuất đang chờ duyệt · <${actionLink}|Mở Dashboard>`,
        },
      ],
    });
  } else {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `<${baseUrl}/app?view=dashboard|Mở Life OS Dashboard>`,
        },
      ],
    });
  }

  return blocks;
}

export function buildMiddayNudgeBlocks(input: {
  remainingTasks: { id: string; title: string }[];
  moodPrompt?: string;
  appBaseUrl?: string;
}): SlackBlock[] {
  const baseUrl = input.appBaseUrl ?? getAppBaseUrl();
  const topTask = input.remainingTasks[0];
  const taskSummary =
    input.remainingTasks.length > 0
      ? input.remainingTasks
          .slice(0, 4)
          .map((t) => `• ${t.title}`)
          .join("\n")
      : "Bạn không còn task nặng nào cho hôm nay — cứ giữ nhịp nhẹ nhàng nhé.";

  const blocks: SlackBlock[] = [
    {
      type: "header",
      text: { type: "plain_text", text: "🌤️ Check-in giữa ngày", emoji: true },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `${input.moodPrompt ?? "Năng lượng buổi chiều của bạn thế nào?"}\n\n*Còn lại hôm nay:*\n${taskSummary}`,
      },
    },
    buildMoodActionsBlock("Mood"),
  ];

  if (topTask) {
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: `✓ Xong: ${topTask.title.slice(0, 24)}`, emoji: true },
          style: "primary",
          action_id: `task_done:${topTask.id}`,
          value: topTask.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Hơi quá sức", emoji: true },
          action_id: "slip_reason:too_big",
          value: "too_big",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Thiếu năng lượng", emoji: true },
          action_id: "slip_reason:low_energy",
          value: "low_energy",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Bị gián đoạn", emoji: true },
          action_id: "slip_reason:interrupted",
          value: "interrupted",
        },
      ],
    });
  }

  blocks.push({
    type: "context",
    elements: [{ type: "mrkdwn", text: `<${baseUrl}/app?view=dashboard|Mở Life OS>` }],
  });

  return blocks;
}

export function buildEveningCheckInBlocks(input: {
  completedCount: number;
  remainingTasks: { id: string; title: string }[];
  habitsLeft: { id: string; title: string }[];
  todaySpentText?: string;
  appBaseUrl?: string;
}): SlackBlock[] {
  const baseUrl = input.appBaseUrl ?? getAppBaseUrl();
  const blocks: SlackBlock[] = [
    {
      type: "header",
      text: { type: "plain_text", text: "🌙 Tổng kết cuối ngày", emoji: true },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          input.completedCount > 0
            ? `Hôm nay bạn đã hoàn thành *${input.completedCount}* việc — rất tốt rồi! 🎉`
            : "Hôm nay có thể chưa xong đầu việc nào trên danh sách, nhưng nghỉ ngơi và nạp lại năng lượng cũng là một phần của tiến bộ nhé.",
      },
    },
  ];

  if (input.remainingTasks.length > 0) {
    const lines = input.remainingTasks
      .slice(0, 4)
      .map((t) => `• ${t.title}`)
      .join("\n");
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Việc còn lại:*\n${lines}\n_Nếu chưa kịp làm, bấm Dời nhẹ hoặc chọn lý do để mình xếp lại sang ngày mai nhé._`,
      },
    });
    const first = input.remainingTasks[0];
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: `✓ Đã xong: ${first.title.slice(0, 22)}`, emoji: true },
          style: "primary",
          action_id: `task_done:${first.id}`,
          value: first.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Dời sang mai", emoji: true },
          action_id: `task_slip:${first.id}`,
          value: first.id,
        },
      ],
    });
  }

  if (input.habitsLeft.length > 0) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Thói quen còn nhẹ nhàng:* ${input.habitsLeft.map((h) => h.title).join(", ")}`,
      },
    });
  }

  if (input.todaySpentText) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Chi tiêu hôm nay:* ${input.todaySpentText}` },
    });
  }

  blocks.push(buildMoodActionsBlock("Tâm trạng"), {
    type: "context",
    elements: [{ type: "mrkdwn", text: `<${baseUrl}/app?view=reviews|Viết Daily Review>` }],
  });

  return blocks;
}

export function buildWeeklyReviewBlocks(input: {
  weekRange: string;
  completedTasksCount: number;
  tasksCreatedCount: number;
  habitAvgConsistency: number;
  incomeText: string;
  expenseText: string;
  topProjects: { name: string; progress: number }[];
  appBaseUrl?: string;
}): SlackBlock[] {
  const baseUrl = input.appBaseUrl ?? getAppBaseUrl();
  const projectLines =
    input.topProjects.length > 0
      ? input.topProjects
          .slice(0, 5)
          .map((p) => `• *${p.name}*: ${p.progress}%`)
          .join("\n")
      : "• Chưa có dự án đang chạy";

  return [
    {
      type: "header",
      text: { type: "plain_text", text: `📊 Weekly Review (${input.weekRange})`, emoji: true },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Hoàn thành:* ${input.completedTasksCount} việc (mới thêm: ${input.tasksCreatedCount})\n*Độ đều đặn thói quen 7 ngày:* ${input.habitAvgConsistency}%\n*Tài chính tuần:* Thu ${input.incomeText} · Chi ${input.expenseText}`,
      },
    },
    {
      type: "section",
      text: { type: "mrkdwn", text: `*Dự án đang theo:*\n${projectLines}` },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `<${baseUrl}/app?view=reviews|Mở Weekly Review trên Life OS>`,
        },
      ],
    },
  ];
}
