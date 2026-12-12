import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, parseJsonObject } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { roundCurrency } from "@/lib/finance-commitments";
import type { HabitMetadata } from "@/types/life-os";

export const Route = createFileRoute("/api/stats")({
  server: {
    handlers: {
      // GET /api/stats — dashboard overview
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const now = new Date();
        const startOfToday = new Date(now);
        startOfToday.setHours(0, 0, 0, 0);
        const endOfToday = new Date(now);
        endOfToday.setHours(23, 59, 59, 999);
        const startOfWeek = new Date(now);
        startOfWeek.setDate(now.getDate() - now.getDay());
        startOfWeek.setHours(0, 0, 0, 0);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);

        const [
          inboxCount,
          tasksToday,
          tasksOverdue,
          tasksWeek,
          activeProjects,
          habits,
          reviews,
          itemsByDomain,
          itemsByType,
          completedToday,
          weekTransactions,
        ] = await Promise.all([
          db.item.count({ where: { status: "inbox" } }),
          db.item.count({
            where: {
              type: "task",
              status: "active",
              dueDate: { gte: startOfToday, lte: endOfToday },
            },
          }),
          db.item.count({
            where: { type: "task", status: "active", dueDate: { lt: startOfToday } },
          }),
          db.item.count({
            where: {
              type: "task",
              status: "active",
              dueDate: { gte: startOfWeek, lte: endOfWeek },
            },
          }),
          db.project.count({ where: { status: "active" } }),
          db.item.findMany({
            where: { type: "habit", status: "active" },
            include: { habitLogs: { where: { date: { gte: startOfWeek } } } },
          }),
          db.review.findMany({ orderBy: { date: "desc" }, take: 7 }),
          db.item.groupBy({
            by: ["domainId"],
            where: { status: { not: "archived" } },
            _count: true,
          }),
          db.item.groupBy({
            by: ["type"],
            where: { status: { not: "archived" } },
            _count: true,
          }),
          db.item.count({
            where: { status: "done", completedAt: { gte: startOfToday, lte: endOfToday } },
          }),
          db.financeTransaction.findMany({
            where: {
              kind: { in: ["income", "expense"] },
              occurredAt: { gte: startOfWeek, lte: endOfWeek },
            },
            select: { kind: true, amount: true },
          }),
        ]);

        const habitStats = habits.map((h) => {
          const meta = parseJsonObject<HabitMetadata>(h.metadata);
          return {
            id: h.id,
            title: h.title,
            target: meta?.target,
            unit: meta?.unit,
            doneThisWeek: h.habitLogs.length,
            streak: meta?.streak || 0,
          };
        });

        const domains = await db.domain.findMany();
        const domainMap = Object.fromEntries(domains.map((d) => [d.id, d]));
        const byDomain = itemsByDomain.map((g) => ({
          domain: domainMap[g.domainId || ""]?.key,
          name: domainMap[g.domainId || ""]?.name,
          color: domainMap[g.domainId || ""]?.color,
          count: g._count,
        }));

        const byType = itemsByType.map((g) => ({ type: g.type, count: g._count }));

        let weekIncome = 0;
        let weekExpense = 0;
        for (const tx of weekTransactions) {
          const amount = Number(tx.amount);
          if (tx.kind === "income") weekIncome += amount;
          else if (tx.kind === "expense") weekExpense += amount;
        }
        weekIncome = roundCurrency(weekIncome);
        weekExpense = roundCurrency(weekExpense);

        return ok({
          inboxCount,
          tasksToday,
          tasksOverdue,
          tasksWeek,
          activeProjects,
          completedToday,
          byDomain,
          byType,
          habitStats,
          lastReview: reviews[0] || null,
          reviewCount: reviews.length,
          week: { income: weekIncome, expense: weekExpense },
        });
      },
    },
  },
});
