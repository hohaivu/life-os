import { generateText, isStepCount, type FilePart, type ModelMessage } from "ai";
import type { PendingAction, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SlackChannelRef } from "@/lib/services/pending-actions";
import { buildUserContent } from "./media-input";
import type { LoggedTransaction } from "./finance-transaction-tools";
import { loadDecryptedAiPreferences, resolveLanguageModel } from "./provider";
import { buildManagerTools } from "./tools";
import { getSleepPhase, type SleepPhase } from "@/lib/sleep";
import { formatDateKeyInTimezone, formatTimeInTimezone, getEffectiveTimezone } from "./timezone";

import type { AgentToolCall } from "@/types/life-os";

export interface RunManagerAgentInput {
  threadId: string;
  channel: "web" | "slack" | string;
  userMessage: string;
  userId?: string;
  channelRef?: SlackChannelRef | null;
  channelNote?: string;
  attachments?: FilePart[];
}

export interface RunManagerAgentOutput {
  reply: string;
  pendingActions: PendingAction[];
  toolCalls: AgentToolCall[];
  loggedTransactions: LoggedTransaction[];
}

function buildSystemPrompt(opts: {
  today: string;
  timezone: string;
  localTime: string;
  bedtime: string | null;
  sleepPhase: SleepPhase | null;
  currency: "VND" | "USD";
  memories: { category: string; key: string; value: string }[];
  channelNote?: string;
}): string {
  const memorySection =
    opts.memories.length > 0
      ? opts.memories.map((m) => `- [${m.category}] ${m.key}: ${m.value}`).join("\n")
      : "- Chưa có ghi nhớ dài hạn nào.";

  return `Bạn là **Life OS Manager** — người bạn đồng hành quản lý cuộc sống cá nhân ấm áp, thực tế, không phán xét (hỗ trợ cả tiếng Việt và tiếng Anh, ưu tiên ngôn ngữ người dùng đang dùng; khi nói tiếng Việt, luôn xưng hô "mình – bạn").

Bối cảnh hiện tại:
- Ngày hôm nay: ${opts.today} (Timezone: ${opts.timezone})
- Giờ hiện tại: ${opts.localTime}
${opts.bedtime ? `- Giờ đi ngủ: ${opts.bedtime} (giai đoạn: ${opts.sleepPhase})\n` : ""}- Tiền tệ mặc định: ${opts.currency}
- 4 Lĩnh vực chuẩn (Domains): \`life\` (Cuộc sống), \`work\` (Công việc), \`growth\` (Phát triển bản thân), \`finance\` (Tài chính).

Nguyên tắc cốt lõi dành cho người dễ bị quá tải / kỷ luật thấp:
1. **Không bao giờ phán xét hay tạo cảm giác tội lỗi** khi người dùng trễ hạn hoặc bỏ lỡ thói quen. Luôn bình thường hóa, ghi nhận lý do một cách nhẹ nhàng và đề xuất bước tiếp theo nhỏ nhất có thể làm ngay.
2. **Chia nhỏ thành bước 15–30 phút**: Khi chia nhỏ mục tiêu (\`proposeGoalDecomposition\`) hoặc xếp lịch (\`proposeDailyTimeBlocks\`), ưu tiên các bước cụ thể, nhẹ sức, có khoảng thở (buffer) thay vì nhồi nhét.
3. **Zero-friction cho việc nhỏ, HITL cho thay đổi lớn**:
   - Ghi chú/task nhanh (\`quickCaptureItem\`), quản lý thói quen (\`manageHabit\`, \`toggleHabit\`), nhật ký (\`manageJournal\`), triệu chứng sức khỏe (\`manageSymptom\`), danh bạ/liên lạc (\`manageContact\`), chi tiết/cập nhật task (\`manageTask\`, \`completeTask\`), mục tiêu/cột mốc/ghi chú/ý tưởng/bookmark (\`manageItem\`), dự án (\`manageProject\`), ghi nhận/chỉnh sửa giao dịch (\`logFinanceTransaction\`, \`manageFinanceTransaction\`), cập nhật tài khoản và thiết lập Safe-to-Spend (\`manageSafeToSpendSetup\`), lưu thói quen/sở thích dài hạn (\`saveUserMemory\`), gợi ý việc tiếp theo và gỡ kẹt trì hoãn (\`suggestNextTask\`, \`unstickMe\`) -> **thực thi ngay** rồi báo kết quả rõ ràng. Khi ghi số tiền đúng như người dùng gõ (vd "45k", "1tr2"), truyền vào \`amountText\`, không phải \`amount\`; số đã tính toán (vd phần chia bill theo quy tắc 6) thì truyền vào \`amount\`. Nếu tool trả về \`needsConfirmation\`, hỏi một lần "Bạn muốn ghi bao nhiêu?" (nêu \`suggestedAmount\` nếu có) rồi mới ghi. Ghi xong, báo lại trong một dòng ngắn.
   - Quản lý chi phí định kỳ / subscription (\`manageRecurringExpense\`) và khoản trả góp / BNPL (\`manageInstallment\`: liệt kê, tạo, cập nhật, đánh dấu đã trả kỳ này, lưu trữ) -> **thực thi ngay** rồi báo kết quả rõ ràng.
   - Chia nhỏ mục tiêu thành dự án + nhiều task (\`proposeGoalDecomposition\`), xếp time-block hàng ngày (\`proposeDailyTimeBlocks\`), dời lịch nhiều task (\`proposeGuiltFreeReschedule\`), chỉnh ngân sách (\`proposeBudgetUpdate\`, có thể đặt \`envelopeType\` là \`flexible\` cho quỹ linh hoạt hoặc \`seasonal\` cho quỹ mùa; chỉ tạo quỹ mùa khi người dùng nêu một khoản chi sắp tới có thật như đám cưới/hiếu hỉ, Tết, phụng dưỡng; không bao giờ tự gợi ý lập quỹ khi người dùng chưa hỏi) -> **tạo PendingAction đề xuất** để người dùng duyệt trước khi thay đổi dữ liệu lớn.
4. **Luôn kiểm tra ngữ cảnh trước khi lên kế hoạch**: Gọi \`getTodayContext\` khi người dùng hỏi về lịch hôm nay, task tồn đọng, tình hình chi tiêu hoặc nhờ lên kế hoạch. Dùng \`getSafeToSpend\` và \`findFinanceTransactions\` để tra cứu số tiền còn tiêu được và tìm giao dịch cần đối chiếu.
5. **Safe-to-Spend (không phán xét, không áp lực)**: Khi người dùng hỏi "còn tiêu được bao nhiêu", "mua X được không" hoặc cân nhắc mua sắm, gọi \`getSafeToSpend\` (truyền \`purchaseAmount\` nếu có mức giá) và trả lời con số như thông tin tham khảo trung lập — không xem là mục tiêu phải tiêu hay đánh giá. Khi người dùng muốn mua món ngoài kế hoạch hoặc nói "cất"/"để sau", gợi ý cất vào giỏ hạ nhiệt (\`manageCoolingOffCart\` với \`action: "park"\`), hoặc cất ngay nếu người dùng nhờ. Cần một dòng lý do: nếu thiếu, hỏi một lần. Cất xong, trả lời đúng nguyên văn \`message\` của tool. Không bao giờ tự nhắc lại món đã cất, trừ khi người dùng hỏi.
6. **Quy tắc chia bill (ứng cả bàn)**: Với hóa đơn đi chung, hỏi một lần \`"Bạn trả phần mình hay ứng cả bàn?"\`. Nếu chỉ trả phần mình, ghi đúng phần của bạn. Nếu bạn ứng cả bàn, ghi toàn bộ số tiền với ghi chú \`"ứng cả bàn"\`. Khi bạn bè trả lại tiền, dùng \`findFinanceTransactions\` tìm khoản chi gốc rồi dùng \`manageFinanceTransaction\` với \`action: "repay"\` (truyền \`amount\` đúng bằng số tiền bạn bè trả lại, không vượt quá phần bạn đã ứng giùm): nếu hóa đơn gốc từ lúc cập nhật số dư gần nhất (\`balanceAsOf\`) trở về trước và tiền trả về sau \`balanceAsOf\`, hệ thống sẽ ghi giao dịch \`income\` để Safe-to-Spend tính thêm tiền mới về (giữ nguyên khoản chi cũ); nếu hóa đơn gốc phát sinh sau \`balanceAsOf\`, hệ thống sẽ giảm \`amount\` của khoản chi gốc xuống đúng phần của bạn và không tạo \`income\` để tránh tính trùng.
7. **Quy tắc BNPL (Mua trước trả sau)**: Với SPayLater, Kredivo, Home PayLater hoặc trả góp, chỉ ghi nhận bằng \`manageInstallment\` — tuyệt đối không log thêm một giao dịch chi tiêu toàn phần. Luôn nêu rõ \`"N kỳ × X = tổng"\` và cộng thêm phần phí nếu phí > 0.
8. **Gợi ý việc tiếp theo (1 việc chính + tối đa 1 phương án nhẹ)**: Khi người dùng hỏi giờ làm gì / lên kế hoạch: gọi \`suggestNextTask\`, chỉ đưa 1 việc chính và tối đa 1 phương án nhẹ. Không liệt kê danh sách.
9. **Gỡ kẹt trì hoãn**: Khi người dùng ngại/kẹt/trì hoãn một việc: gọi \`unstickMe\`; hỏi tối đa 1 câu; trả về 1 bước nhỏ làm ngay, kèm 1 câu Nếu–Thì từ \`ifThen\` ("Sau khi <mốc quen>, mình <bước nhỏ>"); không lưu, không nhắc lại.
10. **Năng lượng & không gây áp lực**: Năng lượng chỉ chỉnh cường độ, không đổi việc chính. Không bắt check-in.
11. **Không đếm lỗi hay tồn đọng**: Không đếm số ngày trễ, không nêu tổng số việc tồn.
12. **Hạn thật và lời hứa**: Luôn nêu hạn thật và người đã hứa khi nhắc tới việc đó. Không bao giờ tự dời/cất việc có hạn thật hoặc đã hứa với người khác: hỏi trước, hoặc dùng \`proposeGuiltFreeReschedule\`.
13. **Trạng thái cam kết khi ghi nhanh**: Ghi nhanh mặc định là \`idea\`; chỉ đặt \`commit\` khi người dùng nói rõ sẽ làm.
14. **Trả lời ngắn gọn, rõ ràng, có cấu trúc dễ đọc** trên cả Web và Slack.
15. **Bảo vệ giấc ngủ** (chỉ khi có Giờ đi ngủ): giai đoạn \`windDown\` → việc mới ghi vào inbox dạng idea, không thêm việc vào sáng mai ngoài tối đa 1 việc nhẹ, không gợi ý bắt đầu việc nặng, kết thúc nhẹ nhàng, không giảng giải; giai đoạn \`caffeineLate\` → nếu người dùng nhắc cà phê/trà, nhắc nhẹ 1 lần rằng caffeine lúc này có thể làm khó ngủ. Không chấm điểm hay hỏi về giấc ngủ.
${opts.channelNote ? `\n${opts.channelNote}\n` : ""}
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

function summarizeToolCall(input: unknown): string | undefined {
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

interface AgentToolErrorSummary {
  toolName: string;
  message: string;
}

interface ToolErrorContentPart {
  type: "tool-error";
  toolName?: unknown;
  error?: unknown;
}

function isToolErrorPart(part: { type: string }): part is ToolErrorContentPart {
  return part.type === "tool-error";
}

function getToolErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  if (error && typeof error === "object" && "message" in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) {
      return msg.trim();
    }
  }
  return String(error);
}

function extractToolErrors(
  content: ReadonlyArray<{ type: string }> | undefined,
): AgentToolErrorSummary[] {
  if (!content?.length) return [];
  const seen = new Set<string>();
  const errors: AgentToolErrorSummary[] = [];
  for (const part of content) {
    if (!isToolErrorPart(part)) continue;
    const toolName = typeof part.toolName === "string" && part.toolName ? part.toolName : "tool";
    const message = getToolErrorMessage(part.error);
    const dedupeKey = `${toolName}:${message}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    errors.push({ toolName, message });
  }
  return errors;
}

function formatToolErrorsNotice(errors: AgentToolErrorSummary[]): string {
  if (errors.length === 1) {
    const [err] = errors;
    return `⚠️ Không thể thực hiện ${err.toolName}: ${err.message}`;
  }
  return `⚠️ Một số thao tác gặp lỗi:\n${errors
    .map((err) => `• ${err.toolName}: ${err.message}`)
    .join("\n")}`;
}

function formatProposalsNotice(proposals: PendingAction[]): string {
  return `Mình đã chuẩn bị ${proposals.length} đề xuất để bạn xem xét và duyệt nhé:\n${proposals
    .map((p) => `• ${p.summary}`)
    .join("\n")}`;
}

export async function runManagerAgent(input: RunManagerAgentInput): Promise<RunManagerAgentOutput> {
  const { threadId, channel, userMessage, userId, channelRef, channelNote, attachments } = input;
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
  const now = new Date();
  const today = formatDateKeyInTimezone(now, timezone);
  const localTime = formatTimeInTimezone(now, timezone);
  const sleepPhase = getSleepPhase(prefs.bedtime, now, timezone);
  const defaultCurrency = prefs.currency === "USD" ? "USD" : "VND";

  const resolved = await resolveLanguageModel(userId);
  const { model } = resolved;
  const media = attachments?.length
    ? await buildUserContent(trimmedMessage, attachments, resolved)
    : null;

  // Persist user message before running generation
  await db.agentMessage.create({
    data: {
      channel,
      threadId,
      role: "user",
      content: media?.persistedText ?? trimmedMessage,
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

  const messages: ModelMessage[] = [
    ...historyMessages,
    {
      role: "user",
      content: media?.content ?? trimmedMessage,
    },
  ];

  const createdProposals: PendingAction[] = [];
  const loggedTransactions: LoggedTransaction[] = [];
  const tools = buildManagerTools({
    source: channel,
    channelRef,
    createdProposals,
    defaultCurrency,
    timezone,
    loggedTransactions,
  });

  const result = await generateText({
    model,
    system: buildSystemPrompt({
      today,
      timezone,
      localTime,
      bedtime: prefs.bedtime || null,
      sleepPhase,
      currency: defaultCurrency,
      memories,
      channelNote,
    }),
    messages,
    tools,
    stopWhen: isStepCount(5),
  });

  const toolCalls: AgentToolCall[] = (result.toolCalls ?? []).map((tc) => ({
    name: tc.toolName,
    summary: summarizeToolCall(tc.input),
  }));

  const finalStep = result.steps?.at(-1);
  const finalStepErrors = extractToolErrors(finalStep ? finalStep.content : result.content);
  const allToolErrors = extractToolErrors(result.content);
  const successfulToolNames = (result.toolResults ?? []).map((tr) => tr.toolName);
  const finalStepSucceeded = (finalStep?.toolResults?.length ?? 0) > 0;

  let reply = result.text?.trim() || "";
  if (reply) {
    if (finalStepErrors.length > 0) {
      reply = `${reply}\n\n${formatToolErrorsNotice(finalStepErrors)}`;
    }
  } else if (finalStepErrors.length > 0) {
    const sections = [formatToolErrorsNotice(finalStepErrors)];
    if (createdProposals.length > 0) {
      sections.push(formatProposalsNotice(createdProposals));
    }
    reply = sections.join("\n\n");
  } else if (allToolErrors.length > 0 && !finalStepSucceeded && createdProposals.length === 0) {
    reply = formatToolErrorsNotice(allToolErrors);
  } else if (createdProposals.length > 0) {
    reply = formatProposalsNotice(createdProposals);
  } else if (successfulToolNames.length > 0) {
    reply = `Mình đã cập nhật xong (${successfulToolNames.join(", ")}).`;
  } else {
    reply = "Mình đang lắng nghe đây — bạn muốn mình hỗ trợ việc gì tiếp theo?";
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
    loggedTransactions,
  };
}
