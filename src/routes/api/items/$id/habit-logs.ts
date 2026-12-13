import { createFileRoute } from "@tanstack/react-router";
import { dateKeyToStoredDate, formatDateKeyInTimezone, toStoredDateKey } from "@/lib/ai/timezone";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { withApiAuthParams } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { toggleHabitLogForDayKey } from "@/lib/services/life";
import { resolveUserTimezone } from "@/lib/services/preferences";
import { toggleHabitLogSchema } from "@/lib/validators";

// GET /api/items/[id]/habit-logs
// POST /api/items/[id]/habit-logs — toggle log for a given date
export const Route = createFileRoute("/api/items/$id/habit-logs")({
  server: {
    handlers: {
      GET: withApiAuthParams(async ({ params }) => {
        const { id } = params;
        const logs = await db.habitLog.findMany({
          where: { itemId: id },
          orderBy: { date: "desc" },
        });
        return ok({ logs });
      }),
      POST: withApiAuthParams(async ({ request, params, auth }) => {
        const { id } = params;
        const parsed = await parseValidatedBody(request, toggleHabitLogSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        let key = parsed.data.date;
        if (!key) {
          const tz = await resolveUserTimezone(auth.userId);
          key = formatDateKeyInTimezone(new Date(), tz);
        }
        const date = dateKeyToStoredDate(key);
        if (Number.isNaN(date.getTime()) || toStoredDateKey(date) !== key) {
          return bad("Invalid date", 400);
        }

        const result = await toggleHabitLogForDayKey({
          itemId: id,
          dateKey: key,
          value: parsed.data.value,
          note: parsed.data.note,
          level: parsed.data.level,
        });
        return ok(result);
      }),
    },
  },
});
