import { tool } from "ai";
import { z } from "zod";
import { toIsoOrNull } from "@/lib/dates";
import { db } from "@/lib/db";
import { getTodayCheckIn } from "@/lib/services/check-ins";
import {
  applyCleanSlate,
  DEFAULT_IDLE_DAYS,
  getCleanSlatePreview,
  undoCleanSlate,
} from "@/lib/services/clean-slate";
import {
  declareBacklogBankruptcyOutputSchema,
  suggestNextTaskOutputSchema,
  unstickMeOutputSchema,
} from "./output-schemas/core";
import {
  type EnergyLevel,
  type FreeMinutesResult,
  LIGHT_FREE_MINUTES,
  loadFreeMinutes,
  loadNextTaskCandidates,
  type NextTaskCandidate,
  pickMainAndLight,
  type TaskIntensity,
} from "@/lib/services/next-task";

export const STUCK_REASON_VALUES = [
  "dont_know_start",
  "too_big",
  "fear_bad",
  "missing_info",
  "low_energy",
  "not_important",
] as const;

export type StuckReason = (typeof STUCK_REASON_VALUES)[number];

const STUCK_REASON_ENUM = z.enum(STUCK_REASON_VALUES);

const UNSTICK_QUESTION = "Điều gì đang làm việc này khó bắt đầu?";

const UNSTICK_OPTIONS: ReadonlyArray<{ reason: StuckReason; label: string }> = [
  { reason: "dont_know_start", label: "Chưa biết bắt đầu từ đâu" },
  { reason: "too_big", label: "Việc nghe hơi lớn hoặc dài" },
  { reason: "fear_bad", label: "Ngại làm chưa đủ tốt" },
  { reason: "missing_info", label: "Thiếu thông tin hoặc đang chờ ai đó" },
  { reason: "low_energy", label: "Hôm nay hơi mệt / đuối sức" },
  { reason: "not_important", label: "Không chắc việc này còn đáng làm" },
];

const UNSTICK_STRATEGY_TABLE: Record<
  StuckReason,
  {
    timeboxMinutes: number;
    buildInstruction: (title: string, promisedTo?: string | null) => string;
    ifThen: (title: string, promisedTo?: string | null) => string;
  }
> = {
  dont_know_start: {
    timeboxMinutes: 2,
    buildInstruction: (title) =>
      `Chọn đúng 1 thao tác đầu tiên thật cụ thể cho "${title}" (ví dụ mở đúng tài liệu hoặc viết 1 dòng mở đầu) và làm trong 2 phút, không cần làm trọn vẹn.`,
    ifThen: (title) =>
      `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ làm đúng 1 thao tác đầu tiên trong 2 phút cho "${title}".`,
  },
  too_big: {
    timeboxMinutes: 2,
    buildInstruction: (title) =>
      `Thu nhỏ "${title}" xuống chỉ còn 1 mẩu nhỏ làm được ngay lúc này trong 2 phút; xong mẩu đó rồi mới tính tiếp.`,
    ifThen: (title) =>
      `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ làm phần nhỏ nhất trong 2 phút cho "${title}".`,
  },
  fear_bad: {
    timeboxMinutes: 1,
    buildInstruction: (title) =>
      `Cho phép mình làm bản nháp thật xấu cho "${title}": viết 3 gạch đầu dòng xấu nhất trong 60 giây, tuyệt đối chưa chỉnh sửa.`,
    ifThen: (title) =>
      `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ viết 3 gạch đầu dòng nháp trong 60 giây cho "${title}".`,
  },
  missing_info: {
    timeboxMinutes: 5,
    buildInstruction: (title) =>
      `Gọi tên chính xác 1 thông tin đang thiếu hoặc 1 người cần hỏi để mở nút cho "${title}", rồi nhắn hỏi hoặc tra cứu trong 5 phút.`,
    ifThen: (title) =>
      `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ nhắn hỏi hoặc tra 1 thông tin còn thiếu trong 5 phút cho "${title}".`,
  },
  low_energy: {
    timeboxMinutes: 2,
    buildInstruction: (title) =>
      `Làm phiên bản nhẹ nhất của "${title}" trong 2 phút (chỉ mở ra xem hoặc ghi 1 dòng giữ chỗ), hoặc cho phép mình nghỉ ngơi thật sự một chút mà không áy náy.`,
    ifThen: (title) =>
      `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ mở ra và ghi 1 dòng giữ chỗ trong 2 phút cho "${title}".`,
  },
  not_important: {
    timeboxMinutes: 1,
    buildInstruction: (title, promisedTo) => {
      const person = promisedTo?.trim();
      if (person) {
        return `Việc "${title}" đã hứa với ${person} nên đừng im lặng bỏ qua; hãy nhắn báo sớm với ${person} để xin dời hoặc thống nhất lại, và hỏi người dùng xác nhận trước khi lưu trữ hay thay đổi trạng thái việc này.`;
      }
      return `Cân nhắc xem có nên bỏ qua hoặc lưu trữ "${title}" không; hỏi người dùng xác nhận trước khi lưu trữ và không tự ý thay đổi trạng thái việc này.`;
    },
    ifThen: (title, promisedTo) => {
      const person = promisedTo?.trim();
      return person
        ? `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ nhắn ${person} 1 câu để thống nhất lại "${title}".`
        : `Sau khi [mốc quen, ví dụ: mở laptop], mình sẽ dành 1 phút quyết định giữ hay bỏ "${title}".`;
    },
  },
};

const UNSTICK_ITEM_SELECT = {
  id: true,
  type: true,
  title: true,
  status: true,
  dueDate: true,
  durationMinutes: true,
  rescheduleCount: true,
  hardDeadline: true,
  promisedTo: true,
} as const;

function toEnergyLevel(value?: number): EnergyLevel | undefined {
  if (value === 1 || value === 2 || value === 3) {
    return value;
  }
  return undefined;
}

function serializeSuggestedTask(task: NextTaskCandidate | null) {
  if (!task) return null;
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    durationMinutes: task.durationMinutes,
    rescheduleCount: task.rescheduleCount,
    hardDeadline: task.hardDeadline,
    promisedTo: task.promisedTo,
    domain: task.domain ?? null,
  };
}

function buildSuggestNote(
  hasMain: boolean,
  hasLight: boolean,
  intensity: TaskIntensity,
  { freeMinutes, nextEvent }: FreeMinutesResult,
): string {
  if (!hasMain) {
    return "Không có việc nào đang mở lúc này. Bạn có thể nghỉ ngơi hoặc ghi nhanh một việc nhỏ khi sẵn sàng.";
  }
  if (typeof freeMinutes === "number" && freeMinutes < LIGHT_FREE_MINUTES && nextEvent) {
    const gap =
      freeMinutes === 0
        ? `Bạn đang trong lịch "${nextEvent.title}"`
        : `Còn khoảng ${freeMinutes} phút trước "${nextEvent.title}"`;
    return hasLight
      ? `Chỉ gợi ý đúng hai việc này, không liệt kê thêm danh sách. ${gap}, nên đưa phương án nhẹ trước cho vừa khoảng trống, rồi nhắc việc chính để làm sau lịch.`
      : `Chỉ gợi ý đúng việc chính này, không liệt kê thêm danh sách. ${gap}, nên gợi ý chỉ bắt đầu một bước nhỏ nhẹ nhàng; hiện không có phương án nhẹ phù hợp.`;
  }
  if (hasLight) {
    return intensity === "light"
      ? 'Chỉ gợi ý đúng hai việc này, không liệt kê thêm danh sách. Đưa việc chính trước với nhịp nhẹ nhàng vì năng lượng đang thấp, kèm phương án nhẹ như "nếu hôm nay hơi đuối".'
      : 'Chỉ gợi ý đúng hai việc này, không liệt kê thêm danh sách. Đưa việc chính trước, kèm phương án nhẹ như "nếu hôm nay hơi đuối".';
  }
  return intensity === "light"
    ? "Chỉ gợi ý đúng việc chính này, không liệt kê thêm danh sách. Gợi ý bắt đầu với nhịp nhẹ nhàng vì năng lượng đang thấp; hiện không có phương án nhẹ phù hợp."
    : "Chỉ gợi ý đúng việc chính này, không liệt kê thêm danh sách; hiện không có phương án nhẹ phù hợp.";
}

function buildUnstickStrategy(
  reason: StuckReason,
  title: string,
  stillWorthIt: boolean,
  promisedTo?: string | null,
) {
  const entry = UNSTICK_STRATEGY_TABLE[reason];
  const baseInstruction = entry.buildInstruction(title, promisedTo);
  const instruction = stillWorthIt
    ? `${baseInstruction} Việc này còn đáng làm không?`
    : baseInstruction;
  return {
    reason,
    instruction,
    timeboxMinutes: entry.timeboxMinutes,
    ifThen: entry.ifThen(title, promisedTo),
  };
}

/**
 * Builds AI/MCP focus tools: `suggestNextTask` (one main + at most one light option),
 * `unstickMe` (diagnose stuck cause and return one small timeboxed first step) and
 * `declareBacklogBankruptcy` (Clean Slate preview/apply/undo with an adjustable idle threshold).
 */
export function buildFocusTools({ timezone }: { timezone: string }) {
  return {
    suggestNextTask: tool({
      description:
        "Pick exactly one main active task and at most one light alternative (<= 15m or energy 1). Reads today's Calendar: returns free minutes until the next event and the event itself. Optional energy (1) or fewer than 30 free minutes makes intensity light without changing the main task. Without energy, today's latest check-in energy is used (`energySource`).",
      inputSchema: z.object({
        energy: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe(
            "Optional current energy level (1=low, 2=medium, 3=high). Never required; user does not need to check in. Adjusts intensity only without changing the main task.",
          ),
      }),
      outputSchema: suggestNextTaskOutputSchema,
      execute: async (input): Promise<z.infer<typeof suggestNextTaskOutputSchema>> => {
        const now = new Date();
        const [{ candidates, todayStart, todayEnd }, calendar, checkInEnergy] = await Promise.all([
          loadNextTaskCandidates(db, { now, timezone }),
          loadFreeMinutes(db, { now, timezone }),
          input.energy === undefined
            ? getTodayCheckIn(timezone, now).then((c) => toEnergyLevel(c?.energy))
            : undefined,
        ]);
        const energy = toEnergyLevel(input.energy) ?? checkInEnergy;
        const energySource =
          input.energy !== undefined ? "input" : checkInEnergy !== undefined ? "checkIn" : null;
        const picked = pickMainAndLight(candidates, {
          todayStart,
          todayEnd,
          energy,
          freeMinutes: calendar.freeMinutes,
        });

        const main = serializeSuggestedTask(picked.main);
        const light = serializeSuggestedTask(picked.light);
        const note = buildSuggestNote(main !== null, light !== null, picked.intensity, calendar);

        return {
          main,
          light,
          intensity: picked.intensity,
          note,
          ...calendar,
          energy: energy ?? null,
          energySource,
        };
      },
    }),

    unstickMe: tool({
      description:
        "Help the user start a task they keep putting off: diagnose the stuck cause with at most one question, or return one small timeboxed first step and record lastSlipReason. Once the user has a first step, offer the returned `ifThen` sentence once, filling the cue from what the user said or a common daily anchor; do not save it, set a reminder or repeat it.",
      inputSchema: z
        .object({
          itemId: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Task item ID to unstick (provide itemId or query)"),
          query: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe(
              "Case-insensitive title substring to find an active task (provide itemId or query)",
            ),
          reason: STUCK_REASON_ENUM.optional().describe(
            "Optional stuck cause. Omit on the first turn to get one short diagnostic question with 6 options.",
          ),
        })
        .refine((val) => Boolean(val.itemId || val.query), {
          message: "Provide at least one of itemId or query.",
        }),
      outputSchema: unstickMeOutputSchema,
      execute: async (input): Promise<z.infer<typeof unstickMeOutputSchema>> => {
        const item = input.itemId
          ? await db.item
              .findUnique({
                where: { id: input.itemId },
                select: UNSTICK_ITEM_SELECT,
              })
              .then((found) =>
                found &&
                found.type === "task" &&
                found.status !== "archived" &&
                found.status !== "done"
                  ? found
                  : null,
              )
          : input.query
            ? await db.item
                .findMany({
                  where: {
                    type: "task",
                    status: "active",
                    title: { contains: input.query, mode: "insensitive" },
                  },
                  select: UNSTICK_ITEM_SELECT,
                  orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
                  take: 1,
                })
                .then((matches) => matches[0] ?? null)
            : null;

        if (!item) {
          return { found: false as const };
        }

        const serialized = {
          id: item.id,
          title: item.title,
          dueDate: toIsoOrNull(item.dueDate),
          durationMinutes: item.durationMinutes,
          rescheduleCount: item.rescheduleCount,
          hardDeadline: item.hardDeadline ?? false,
          promisedTo: item.promisedTo ?? null,
        };
        const stillWorthIt = item.rescheduleCount >= 3;

        if (!input.reason) {
          return {
            found: true as const,
            item: serialized,
            ...(stillWorthIt ? { stillWorthIt: true as const } : {}),
            ask: {
              question: UNSTICK_QUESTION,
              options: UNSTICK_OPTIONS.map((opt) => ({ ...opt })),
            },
          };
        }

        await db.item.update({
          where: { id: item.id },
          data: { lastSlipReason: input.reason },
        });

        const strategy = buildUnstickStrategy(
          input.reason,
          item.title,
          stillWorthIt,
          item.promisedTo,
        );

        return {
          found: true as const,
          item: serialized,
          ...(stillWorthIt ? { stillWorthIt: true as const } : {}),
          strategy,
        };
      },
    }),

    declareBacklogBankruptcy: tool({
      description:
        "Clean Slate for a backlog that went stale: snooze soft active tasks idle for idleDays (default 14) with no or a past due date, clear past due dates on other soft tasks, and expire stale pending actions. Call `preview` first and ask the user once before `apply`. Obligations (hardDeadline or promisedTo) and recurring tasks are never changed. `undo` restores the last apply (shared with the web Clean Slate card).",
      inputSchema: z.object({
        action: z.enum(["preview", "apply", "undo"]),
        idleDays: z
          .number()
          .int()
          .min(7)
          .max(90)
          .optional()
          .describe("Days without an update before a soft task is snoozed (7-90, default 14)."),
      }),
      outputSchema: declareBacklogBankruptcyOutputSchema,
      execute: async ({
        action,
        idleDays = DEFAULT_IDLE_DAYS,
      }): Promise<z.infer<typeof declareBacklogBankruptcyOutputSchema>> => {
        if (action === "undo") {
          return { action, ...(await undoCleanSlate(db)) };
        }
        const now = new Date();
        if (action === "preview") {
          return {
            action,
            idleDays,
            ...(await getCleanSlatePreview(db, now, timezone, { idleDays })),
          };
        }
        const result = await applyCleanSlate(db, now, timezone, "all", { idleDays });
        return { action, idleDays, ...result };
      },
    }),
  };
}
