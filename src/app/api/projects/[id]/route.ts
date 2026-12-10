import { db } from "@/lib/db";
import { ok, bad, notFound, parseBody, parseMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { updateProjectSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/projects/[id] — unified dashboard
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const project = await db.project.findUnique({
    where: { id },
    include: { domain: true },
  });
  if (!project) return notFound();

  const items = await db.item.findMany({
    where: { projectId: id },
    include: { tags: { include: { tag: true } }, domain: true },
  });

  const byType: Record<string, any[]> = {};
  for (const it of items) {
    (byType[it.type] ||= []).push(parseMeta(it as any));
  }

  const tasks = items.filter((i) => i.type === "task");
  const finances = items.filter((i) => i.type === "finance").map((f) => parseMeta(f as any));
  const income = finances.filter((f) => f.metadata?.kind === "income").reduce((s, f) => s + (f.metadata?.amount || 0), 0);
  const expense = finances.filter((f) => f.metadata?.kind === "expense").reduce((s, f) => s + (f.metadata?.amount || 0), 0);

  return ok({
    project,
    items: items.map((i) => parseMeta(i as any)),
    byType,
    stats: {
      total: items.length,
      tasksDone: tasks.filter((t) => t.status === "done").length,
      tasksActive: tasks.filter((t) => t.status === "active").length,
      income,
      expense,
      net: income - expense,
    },
  });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const body = await parseBody(req);
  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid project update payload", 400);
  }

  const project = await db.project.update({
    where: { id },
    data: parsed.data,
    include: { domain: true },
  });
  return ok(parseMeta(project as any));
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  await db.item.updateMany({ where: { projectId: id }, data: { projectId: null } });
  await db.project.delete({ where: { id } }).catch(() => {});
  return ok({ deleted: true });
}
