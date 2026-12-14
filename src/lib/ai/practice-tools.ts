import { tool } from "ai";
import { z } from "zod";
import { db } from "@/lib/db";
import { logPracticeOutputSchema } from "./output-schemas/core";
import { getLocalAnchorUtcDate } from "./timezone";

const MAX_NOTE_LENGTH = 500;
const NOTE_SEPARATOR = " · ";

const PRACTICE_LOOP = [
  "Chọn đúng 1 điểm yếu để luyện hôm nay.",
  "Làm 1 bài tập ngắn nhắm thẳng vào điểm yếu đó.",
  "Nhận phản hồi (tự chấm, nhờ người khác hoặc hỏi AI).",
  "Sửa đúng 1 lỗi rõ nhất.",
  "Làm lại bài đó một lần nữa.",
  "Xong buổi: ghi 1 dòng hôm nay luyện gì, sửa được lỗi nào.",
];

const HABIT_SELECT = { id: true, title: true } as const;

/** Builds the AI/MCP `logPractice` tool: one practice line per day on a habit's HabitLog note. */
export function buildPracticeTools({ timezone }: { timezone: string }) {
  return {
    logPractice: tool({
      description:
        "Practise one skill at a time, tracked as an active habit. Before a session (no line), return the practice loop to guide the user. After a session, ask the user for one line (what they practised, which error they fixed) and save it as today's note on the habit, which also marks the habit done today. Always returns the last few noted lines. Never count missed sessions, mention gaps, or say how long since the last session. To create the practice habit itself, use manageHabit.",
      inputSchema: z
        .object({
          itemId: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Habit item ID (provide exactly one of itemId or query)"),
          query: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe(
              "Case-insensitive title substring of an active habit (provide exactly one of itemId or query)",
            ),
          line: z
            .string()
            .trim()
            .min(1)
            .max(280)
            .optional()
            .describe("One line about today's session. Omit before a session to get the loop."),
        })
        .refine((val) => Boolean(val.itemId) !== Boolean(val.query), {
          message: "Provide exactly one of itemId or query.",
        }),
      outputSchema: logPracticeOutputSchema,
      execute: async ({
        itemId,
        query,
        line,
      }): Promise<z.infer<typeof logPracticeOutputSchema>> => {
        const item = itemId
          ? await db.item.findFirst({
              where: { id: itemId, type: "habit", status: "active" },
              select: HABIT_SELECT,
            })
          : await db.item.findFirst({
              where: {
                type: "habit",
                status: "active",
                title: { contains: query, mode: "insensitive" },
              },
              select: HABIT_SELECT,
              orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
            });

        if (!item) {
          return { found: false as const };
        }

        if (line) {
          const { todayUtc } = getLocalAnchorUtcDate(new Date(), timezone);
          const nextDayUtc = new Date(todayUtc.getTime() + 86400_000);
          // shortcut: unchecking today on the web deletes the log and this note; keep notes elsewhere if that becomes a problem.
          // A legacy day can hold several rows: the newest is the live log; the others stay untouched.
          const existing = await db.habitLog.findFirst({
            where: { itemId: item.id, date: { gte: todayUtc, lt: nextDayUtc } },
            orderBy: { date: "desc" },
          });
          if (existing) {
            // The new line is always kept whole; only the oldest part of the old note is trimmed.
            const room = MAX_NOTE_LENGTH - line.length - NOTE_SEPARATOR.length;
            const note = existing.note
              ? `${existing.note.slice(Math.max(0, existing.note.length - room))}${NOTE_SEPARATOR}${line}`
              : line;
            await db.habitLog.update({ where: { id: existing.id }, data: { note } });
          } else {
            await db.habitLog.create({
              data: { itemId: item.id, date: todayUtc, value: 1, note: line },
            });
          }
        }

        const recentLogs = await db.habitLog.findMany({
          where: { itemId: item.id, NOT: [{ note: null }, { note: "" }] },
          orderBy: { date: "desc" },
          take: 3,
          select: { date: true, note: true },
        });

        return {
          found: true as const,
          item: { id: item.id, title: item.title },
          saved: Boolean(line),
          ...(line ? {} : { loop: PRACTICE_LOOP }),
          recent: recentLogs.map((log) => ({
            date: log.date.toISOString().slice(0, 10),
            note: log.note ?? "",
          })),
        };
      },
    }),
  };
}
