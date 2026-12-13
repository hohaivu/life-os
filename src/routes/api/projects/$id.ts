import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseListMeta, parseValidatedBody } from "@/lib/api";
import { withApiAuthParams } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { sumIncomeExpense } from "@/lib/services/finance";
import { updateProjectSchema } from "@/lib/validators";

// GET /api/projects/[id] — unified dashboard
// PATCH /api/projects/[id]
// DELETE /api/projects/[id]
export const Route = createFileRoute("/api/projects/$id")({
  server: {
    handlers: {
      GET: withApiAuthParams(async ({ params }) => {
        const { id } = params;
        const project = await db.project.findUnique({
          where: { id },
          include: { domain: true },
        });
        if (!project) return notFound();

        const [items, projectTransactions] = await Promise.all([
          db.item.findMany({
            where: { projectId: id },
            include: { tags: { include: { tag: true } }, domain: true },
          }),
          db.financeTransaction.findMany({
            where: { projectId: id, kind: { in: ["income", "expense"] } },
            select: { kind: true, amount: true },
          }),
        ]);

        const parsedItems = parseListMeta(items);
        const byType: Record<string, typeof parsedItems> = {};
        for (const it of parsedItems) {
          (byType[it.type] ||= []).push(it);
        }

        const tasks = parsedItems.filter((i) => i.type === "task");
        const { income, expense, net } = sumIncomeExpense(projectTransactions);

        return ok({
          project,
          items: parsedItems,
          byType,
          stats: {
            total: items.length,
            tasksDone: tasks.filter((t) => t.status === "done").length,
            tasksActive: tasks.filter((t) => t.status === "active").length,
            income,
            expense,
            net,
          },
        });
      }),
      PATCH: withApiAuthParams(async ({ request, params }) => {
        const { id } = params;
        const parsed = await parseValidatedBody(request, updateProjectSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const project = await db.project.update({
          where: { id },
          data: parsed.data,
          include: { domain: true },
        });
        return ok(project);
      }),
      DELETE: withApiAuthParams(async ({ params }) => {
        const { id } = params;
        await db.item.updateMany({ where: { projectId: id }, data: { projectId: null } });
        await db.project.delete({ where: { id } }).catch(() => {});
        return ok({ deleted: true });
      }),
    },
  },
});
