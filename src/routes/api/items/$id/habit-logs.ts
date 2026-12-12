import { createFileRoute } from "@tanstack/react-router";
import { loadDecryptedAiPreferences } from "@/lib/ai/provider";
import { formatDateKeyInTimezone, getEffectiveTimezone } from "@/lib/ai/timezone";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { dateKeyToStoredDate, toStoredDateKey } from "@/lib/services/life";
import { toggleHabitLogSchema } from "@/lib/validators";

// GET /api/items/[id]/habit-logs
// POST /api/items/[id]/habit-logs — toggle log for a given date
export const Route = createFileRoute("/api/items/$id/habit-logs")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const logs = await db.habitLog.findMany({
          where: { itemId: id },
          orderBy: { date: "desc" },
        });
        return ok({ logs });
      },
      POST: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const parsed = await parseValidatedBody(request, toggleHabitLogSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        let key = parsed.data.date;
        if (!key) {
          const prefs = await loadDecryptedAiPreferences(auth.userId);
          const tz = getEffectiveTimezone(prefs.timezone);
          key = formatDateKeyInTimezone(new Date(), tz);
        }
        const date = dateKeyToStoredDate(key);
        if (Number.isNaN(date.getTime()) || toStoredDateKey(date) !== key) {
          return bad("Invalid date", 400);
        }

        const existing = await db.habitLog.findUnique({
          where: { itemId_date: { itemId: id, date } },
        });
        if (existing) {
          await db.habitLog.delete({ where: { id: existing.id } });
          return ok({ logged: false });
        }
        const log = await db.habitLog.create({
          data: { itemId: id, date, value: parsed.data.value ?? 1, note: parsed.data.note },
        });
        return ok({ logged: true, log });
      },
    },
  },
});
