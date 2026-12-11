import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { toggleHabitLogSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/items/[id]/habit-logs
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const logs = await db.habitLog.findMany({ where: { itemId: id }, orderBy: { date: "desc" } });
  return ok({ logs });
}

// POST /api/items/[id]/habit-logs — toggle log for a given date
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const rawBody = await parseBody<unknown>(req);
  const parsed = toggleHabitLogSchema.safeParse(rawBody);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid habit log payload", 400);
  }

  const dateStr = parsed.data.date || new Date().toISOString().slice(0, 10);
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) {
    return bad("Invalid date", 400);
  }
  date.setHours(0, 0, 0, 0);

  const existing = await db.habitLog.findUnique({ where: { itemId_date: { itemId: id, date } } });
  if (existing) {
    await db.habitLog.delete({ where: { id: existing.id } });
    return ok({ logged: false });
  }
  const log = await db.habitLog.create({
    data: { itemId: id, date, value: parsed.data.value ?? 1, note: parsed.data.note },
  });
  return ok({ logged: true, log });
}
