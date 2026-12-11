import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams, parseListMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      // GET /api/search?q=... — search items, projects, tags
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const sp = getSearchParams(request);
        const q = sp.get("q") || "";
        if (!q.trim()) return ok({ items: [], projects: [], tags: [] });

        const itemAnd: Prisma.ItemWhereInput[] = [
          {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { content: { contains: q, mode: "insensitive" } },
            ],
          },
        ];
        if (sp.get("hasDate") === "true") {
          itemAnd.push({
            OR: [
              { dueDate: { not: null } },
              { scheduledAt: { not: null } },
              { startDate: { not: null } },
            ],
          });
        }

        const [items, projects, tags] = await Promise.all([
          db.item.findMany({
            where: { AND: itemAnd },
            take: 20,
            include: { domain: true, project: { select: { id: true, name: true, color: true } } },
            orderBy: { updatedAt: "desc" },
          }),
          db.project.findMany({
            where: {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
              ],
            },
            take: 10,
          }),
          db.tag.findMany({
            where: { name: { contains: q, mode: "insensitive" } },
            take: 10,
            include: { _count: { select: { items: true } } },
          }),
        ]);

        return ok({ items: parseListMeta(items), projects, tags });
      },
    },
  },
});
