import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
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

        const dateStr = parsed.data.date || new Date().toISOString().slice(0, 10);
        const date = new Date(dateStr);
        if (Number.isNaN(date.getTime())) {
          return bad("Invalid date", 400);
        }
        date.setHours(0, 0, 0, 0);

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
