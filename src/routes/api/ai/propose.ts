import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { aiProposeSchema } from "@/lib/validators";
import { runManagerAgent } from "@/lib/ai/agent";
import { AiConfigurationError } from "@/lib/ai/provider";

function buildFocusedPrompt(input: {
  type: "plan_day" | "reflow_slipped" | "decompose_goal" | "weekly_review";
  goalText?: string;
  slipReason?: string;
}): string {
  switch (input.type) {
    case "plan_day":
      return [
        "Hãy xem ngữ cảnh hôm nay (`getTodayContext`) và giúp mình lên kế hoạch ngày hôm nay thật nhẹ nhàng, thực tế.",
        "Ưu tiên chọn 2–4 đầu việc quan trọng nhất, chia thành các block 15–45 phút có khoảng nghỉ ở giữa và gọi `proposeDailyTimeBlocks` để mình duyệt.",
      ].join(" ");
    case "reflow_slipped":
      return [
        "Hãy kiểm tra các việc quá hạn/trễ hạn bằng `getTodayContext`.",
        input.slipReason ? `Lý do mình bị trễ/chưa làm kịp: "${input.slipReason}".` : "",
        "Đừng phán xét — hãy an ủi nhẹ nhàng và dùng `proposeGuiltFreeReschedule` để dời các việc đó sang vài ngày tới thật vừa sức.",
      ]
        .filter(Boolean)
        .join(" ");
    case "decompose_goal":
      return [
        `Mục tiêu mình muốn thực hiện: "${input.goalText?.trim()}".`,
        "Hãy kiểm tra ngữ cảnh (`getTodayContext`) để chọn đúng 1 trong 4 domain (`life`, `work`, `growth`, `finance`), rồi dùng `proposeGoalDecomposition` chia thành 1 dự án và 4–7 bước cực nhỏ (15–30 phút/bước) để mình duyệt.",
      ].join(" ");
    case "weekly_review":
      return [
        "Hãy gọi `getTodayContext` để tổng kết nhẹ nhàng tuần này: những việc đã làm được, thói quen 7 ngày (không phán xét), tình hình chi tiêu/ngân sách, và gợi ý 1–3 ưu tiên nhỏ cho tuần tới.",
      ].join(" ");
  }
}

export const Route = createFileRoute("/api/ai/propose")({
  server: {
    handlers: {
      // POST /api/ai/propose
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const rawBody = await parseBody(request);
        const parsed = aiProposeSchema.safeParse(rawBody);
        if (!parsed.success) {
          return bad(parsed.error.issues[0]?.message || "Invalid propose payload", 400);
        }

        if (parsed.data.type === "decompose_goal" && !parsed.data.goalText?.trim()) {
          return bad("goalText is required when type is decompose_goal", 400);
        }

        const prompt = buildFocusedPrompt(parsed.data);

        try {
          const result = await runManagerAgent({
            threadId: "web-main",
            channel: "web",
            userMessage: prompt,
            userId: auth.userId,
          });

          return ok({
            reply: result.reply,
            pendingActions: result.pendingActions,
          });
        } catch (err) {
          if (err instanceof AiConfigurationError) {
            return bad(err.message, 400);
          }
          const msg = err instanceof Error ? err.message : "AI propose error";
          return bad(msg, 500);
        }
      },
    },
  },
});
