import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ok, bad, parseListMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/search?q=... — search items, projects, tags
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const sp = req.nextUrl.searchParams;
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
}
