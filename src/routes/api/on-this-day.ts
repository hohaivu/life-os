import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, parseMeta, parseStringArray } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/on-this-day")({
  server: {
    handlers: {
      // GET /api/on-this-day — journal entries and reviews from this same day in past years/weeks
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const now = new Date();
        const month = now.getMonth();
        const date = now.getDate();

        const oneYearAgo = new Date(now);
        oneYearAgo.setFullYear(now.getFullYear() - 3);

        const [journals, reviews] = await Promise.all([
          db.item.findMany({
            where: {
              type: "journal",
              status: { not: "archived" },
              OR: [{ scheduledAt: { gte: oneYearAgo } }, { createdAt: { gte: oneYearAgo } }],
            },
            include: { domain: true, project: { select: { id: true, name: true, color: true } } },
            orderBy: { scheduledAt: "desc" },
            take: 200,
          }),
          db.review.findMany({
            where: { date: { gte: oneYearAgo } },
            orderBy: { date: "desc" },
            take: 200,
          }),
        ]);

        const sameDayJournals = journals
          .filter((j) => {
            const d = new Date(j.scheduledAt || j.createdAt);
            return (
              d.getMonth() === month &&
              d.getDate() === date &&
              !(d.getFullYear() === now.getFullYear())
            );
          })
          .map((j) => parseMeta(j));

        const sameDayReviews = reviews
          .filter((r) => {
            const d = new Date(r.date);
            return (
              d.getMonth() === month &&
              d.getDate() === date &&
              !(d.getFullYear() === now.getFullYear())
            );
          })
          .map((r) => ({
            ...r,
            priorities: parseStringArray(r.priorities),
          }));

        const completedOnDay = await db.item.findMany({
          where: {
            completedAt: { gte: oneYearAgo, not: null },
            status: "done",
            type: { in: ["milestone", "bookmark", "goal"] },
          },
          include: { domain: true, project: { select: { id: true, name: true, color: true } } },
          take: 100,
        });

        const sameDayCompleted = completedOnDay
          .filter((i) => {
            const d = new Date(i.completedAt!);
            return (
              d.getMonth() === month &&
              d.getDate() === date &&
              !(d.getFullYear() === now.getFullYear())
            );
          })
          .map((i) => parseMeta(i));

        const hasMatches =
          sameDayJournals.length > 0 || sameDayReviews.length > 0 || sameDayCompleted.length > 0;

        return ok({
          journals: sameDayJournals,
          reviews: sameDayReviews,
          completed: sameDayCompleted,
          yearsAgo: hasMatches
            ? Math.min(
                ...sameDayJournals.map(
                  (j) => now.getFullYear() - new Date(j.scheduledAt ?? j.createdAt).getFullYear(),
                ),
                ...sameDayReviews.map((r) => now.getFullYear() - new Date(r.date).getFullYear()),
                ...sameDayCompleted.map(
                  (c) => now.getFullYear() - new Date(c.completedAt ?? c.createdAt).getFullYear(),
                ),
              )
            : 0,
        });
      },
    },
  },
});
