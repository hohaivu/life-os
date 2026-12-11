import { generateText, isStepCount, type ModelMessage } from "ai";
import type { PendingAction, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SlackChannelRef } from "@/lib/services/pending-actions";
import { loadDecryptedAiPreferences, resolveLanguageModel } from "./provider";
import { buildManagerTools } from "./tools";
import { formatDateKeyInTimezone, getEffectiveTimezone } from "./timezone";

import type { JsonValue } from "@/types/life-os";

export interface RunManagerAgentInput {
  threadId: string;
  channel: "web" | "slack" | string;
  userMessage: string;
  userId?: string;
  channelRef?: SlackChannelRef | null;
}

export type AgentToolCallSummary = {
  name: string;
  summary?: string;
};

export interface RunManagerAgentOutput {
  reply: string;
  pendingActions: PendingAction[];
  toolCalls: AgentToolCallSummary[];
}

function buildSystemPrompt(opts: {
  today: string;
  timezone: string;
  currency: "VND" | "USD";
  memories: { category: string; key: string; value: string }[];
}): string {
  const memorySection =
    opts.memories.length > 0
      ? opts.memories.map((m) => `- [${m.category}] ${m.key}: ${m.value}`).join("\n")
      : "- Chưa có ghi nhớ dài hạn nào.";

  return `Bạn là **Life OS Manager** — người bạn đồng hành quản lý cuộc sống cá nhân ấm áp, thực tế, không phán xét (hỗ trợ cả tiếng Việt và tiếng Anh, ưu tiên ngôn ngữ người dùng đang dùng).

Bối cảnh hiện tại:
- Ngày hôm nay: ${opts.today} (Timezone: ${opts.timezone})
- Tiền tệ mặc định: ${opts.currency}
- 4 Lĩnh vực chuẩn (Domains): \`life\` (Cuộc sống), \`work\` (Công việc), \`growth\` (Phát triển bản thân), \`finance\` (Tài chính).

Nguyên tắc cốt lõi dành cho người dễ bị quá tải / kỷ luật thấp:
1. **Không bao giờ phán xét hay tạo cảm giác tội lỗi** khi người dùng trễ hạn hoặc bỏ lỡ thói quen. Luôn bình thường hóa, ghi nhận lý do một cách nhẹ nhàng và đề xuất bước tiếp theo nhỏ nhất có thể làm ngay.
2. **Chia nhỏ thành bước 15–30 phút**: Khi chia nhỏ mục tiêu (\`proposeGoalDecomposition\`) hoặc xếp lịch (\`proposeDailyTimeBlocks\`), ưu tiên các bước cụ thể, nhẹ sức, có khoảng thở (buffer) thay vì nhồi nhét.
3. **Zero-friction cho việc nhỏ, HITL cho thay đổi lớn**:
   - Ghi chú/task nhanh (\`quickCaptureItem\`), quản lý thói quen (\`manageHabit\`, \`toggleHabit\`), nhật ký (\`manageJournal\`), triệu chứng sức khỏe (\`manageSymptom\`), danh bạ/liên lạc (\`manageContact\`), chi tiết/cập nhật task (\`manageTask\`, \`completeTask\`), mục tiêu/cột mốc/ghi chú/ý tưởng/bookmark (\`manageItem\`), dự án (\`manageProject\`), ghi nhận chi tiêu/thu nhập (\`logFinanceTransaction\`), lưu thói quen/sở thích dài hạn (\`saveUserMemory\`) -> **thực thi ngay** rồi báo kết quả rõ ràng.
   - Chia nhỏ mục tiêu thành dự án + nhiều task (\`proposeGoalDecomposition\`), xếp time-block hàng ngày (\`proposeDailyTimeBlocks\`), dời lịch nhiều task (\`proposeGuiltFreeReschedule\`), chỉnh ngân sách (\`proposeBudgetUpdate\`) -> **tạo PendingAction đề xuất** để người dùng duyệt trước khi thay đổi dữ liệu lớn.
4. **Luôn kiểm tra ngữ cảnh trước khi lên kế hoạch**: Gọi \`getTodayContext\` khi người dùng hỏi về lịch hôm nay, task tồn đọng, tình hình chi tiêu hoặc nhờ lên kế hoạch.
5. **Trả lời ngắn gọn, rõ ràng, có cấu trúc dễ đọc** trên cả Web và Slack.

Ghi nhớ dài hạn về người dùng (UserMemory):
${memorySection}`;
}

interface ToolCallSummaryFields {
  action?: string;
  summary?: string;
  title?: string;
  name?: string;
  goalTitle?: string;
  category?: string;
  amount?: number | string;
  query?: string;
}

function summarizeToolCall(
  _name: string,
  input: ToolCallSummaryFields | JsonValue | undefined,
): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const obj = input as ToolCallSummaryFields;
  const prefix = typeof obj.action === "string" && obj.action ? `${obj.action}: ` : "";
  if (typeof obj.summary === "string" && obj.summary) return obj.summary;
  if (typeof obj.title === "string" && obj.title) return `${prefix}${obj.title}`;
  if (typeof obj.name === "string" && obj.name) return `${prefix}${obj.name}`;
  if (typeof obj.goalTitle === "string" && obj.goalTitle) return obj.goalTitle;
  if (typeof obj.category === "string" && obj.amount !== undefined) {
    return `${obj.category}: ${obj.amount}`;
  }
  if (typeof obj.query === "string" && obj.query) return `${prefix}${obj.query}`;
  if (typeof obj.action === "string" && obj.action) return obj.action;
  return undefined;
}

export async function runManagerAgent(input: RunManagerAgentInput): Promise<RunManagerAgentOutput> {
  const { threadId, channel, userMessage, userId, channelRef } = input;
  const trimmedMessage = userMessage.trim();

  const [prefs, recentMessages, memories] = await Promise.all([
    loadDecryptedAiPreferences(userId),
    db.agentMessage.findMany({
      where: { threadId },
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
    db.userMemory.findMany({
      orderBy: { updatedAt: "desc" },
      take: 25,
    }),
  ]);

  const timezone = getEffectiveTimezone(prefs.timezone);
  const today = formatDateKeyInTimezone(new Date(), timezone);
  const defaultCurrency = prefs.currency === "USD" ? "USD" : "VND";

  const { model } = await resolveLanguageModel(userId);

  // Persist user message before running generation
  await db.agentMessage.create({
    data: {
      channel,
      threadId,
      role: "user",
      content: trimmedMessage,
    },
  });

  const historyMessages: ModelMessage[] = recentMessages
    .slice()
    .reverse()
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  const messages: ModelMessage[] = [...historyMessages, { role: "user", content: trimmedMessage }];

  const createdProposals: PendingAction[] = [];
  const tools = buildManagerTools({
    source: channel,
    channelRef,
    createdProposals,
    defaultCurrency,
    timezone,
  });

  const result = await generateText({
    model,
    system: buildSystemPrompt({
      today,
      timezone,
      currency: defaultCurrency,
      memories: memories.map((m) => ({
        category: m.category,
        key: m.key,
        value: m.value,
      })),
    }),
    messages,
    tools,
    stopWhen: isStepCount(5),
  });

  const toolCalls: AgentToolCallSummary[] = (result.toolCalls ?? []).map((tc) => ({
    name: tc.toolName,
    summary: summarizeToolCall(tc.toolName, tc.input as ToolCallSummaryFields | undefined),
  }));

  let reply = result.text?.trim() || "";
  if (!reply) {
    if (createdProposals.length > 0) {
      reply = `Mình đã chuẩn bị ${createdProposals.length} đề xuất để bạn xem xét và duyệt nhé:\n${createdProposals
        .map((p) => `• ${p.summary}`)
        .join("\n")}`;
    } else if (toolCalls.length > 0) {
      reply = `Mình đã cập nhật xong (${toolCalls.map((t) => t.name).join(", ")}).`;
    } else {
      reply = "Mình đang lắng nghe đây — bạn muốn mình hỗ trợ việc gì tiếp theo?";
    }
  }

  await db.agentMessage.create({
    data: {
      channel,
      threadId,
      role: "assistant",
      content: reply,
      toolCalls: toolCalls.length > 0 ? (toolCalls as Prisma.InputJsonValue) : undefined,
    },
  });

  return {
    reply,
    pendingActions: createdProposals,
    toolCalls,
  };
}
