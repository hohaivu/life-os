import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, parseJsonObject } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { getLocalAnchorUtcDate } from "@/lib/ai/timezone";
import { computeHabitMomentum } from "@/lib/habit-momentum";
import { sumIncomeExpense } from "@/lib/services/finance";
import { resolveUserTimezone } from "@/lib/services/preferences";
import type { HabitMetadata } from "@/types/life-os";

export const Route = createFileRoute("/api/stats")({
  server: {
    handlers: {
      // GET /api/stats — dashboard overview
      GET: withApiAuth(async ({ auth }) => {
        const now = new Date();
        const timezone = await resolveUserTimezone(auth.userId);
        const { todayKey, sevenDayWindowStartUtc } = getLocalAnchorUtcDate(now, timezone);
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
            include: {
              habitLogs: {
                where: { date: { gte: sevenDayWindowStartUtc } },
                select: { date: true, level: true },
              },
            },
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
            minLabel: meta?.minLabel,
            momentum7d: computeHabitMomentum(h.habitLogs, todayKey),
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

        const { income: weekIncome, expense: weekExpense } = sumIncomeExpense(weekTransactions);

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
      }),
    },
  },
});
