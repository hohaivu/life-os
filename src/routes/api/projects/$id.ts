import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseListMeta, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { roundCurrency } from "@/lib/finance-commitments";
import { updateProjectSchema } from "@/lib/validators";

// GET /api/projects/[id] — unified dashboard
// PATCH /api/projects/[id]
// DELETE /api/projects/[id]
export const Route = createFileRoute("/api/projects/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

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
        let income = 0;
        let expense = 0;
        for (const tx of projectTransactions) {
          const amount = Number(tx.amount);
          if (tx.kind === "income") income += amount;
          else if (tx.kind === "expense") expense += amount;
        }
        income = roundCurrency(income);
        expense = roundCurrency(expense);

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
            net: roundCurrency(income - expense),
          },
        });
      },
      PATCH: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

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
      },
      DELETE: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        await db.item.updateMany({ where: { projectId: id }, data: { projectId: null } });
        await db.project.delete({ where: { id } }).catch(() => {});
        return ok({ deleted: true });
      },
    },
  },
});
