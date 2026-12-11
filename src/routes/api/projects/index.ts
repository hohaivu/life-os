import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { bad, getSearchParams, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createProjectSchema } from "@/lib/validators";

// GET /api/projects
// POST /api/projects
export const Route = createFileRoute("/api/projects/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const sp = getSearchParams(request);
        const where: Prisma.ProjectWhereInput = {};
        const status = sp.get("status");
        if (status) {
          where.status = status.split(",").length > 1 ? { in: status.split(",") } : status;
        }
        const domain = sp.get("domain");
        if (domain) where.domainId = domain;

        const projects = await db.project.findMany({
          where,
          orderBy: { updatedAt: "desc" },
          include: {
            domain: true,
            _count: { select: { items: true } },
          },
        });

        if (projects.length === 0) {
          return ok({ projects: [] });
        }

        const projectIds = projects.map((p) => p.id);
        const now = new Date();

        const [groupedStats, upcomingGroups] = await Promise.all([
          db.item.groupBy({
            by: ["projectId", "type", "status"],
            where: {
              projectId: { in: projectIds },
              status: { in: ["active", "done", "inbox"] },
            },
            _count: true,
          }),
          db.item.groupBy({
            by: ["projectId"],
            where: {
              projectId: { in: projectIds },
              status: { in: ["active", "done", "inbox"] },
              dueDate: { gte: now },
            },
            _count: true,
          }),
        ]);

        const statsMap = new Map<
          string,
          {
            itemCount: number;
            taskTotal: number;
            taskDone: number;
            taskActive: number;
            upcomingDue: number;
          }
        >();
        for (const id of projectIds) {
          statsMap.set(id, {
            itemCount: 0,
            taskTotal: 0,
            taskDone: 0,
            taskActive: 0,
            upcomingDue: 0,
          });
        }

        for (const row of groupedStats) {
          if (!row.projectId) continue;
          const entry = statsMap.get(row.projectId);
          if (!entry) continue;
          entry.itemCount += row._count;
          if (row.type === "task") {
            entry.taskTotal += row._count;
            if (row.status === "done") entry.taskDone += row._count;
            if (row.status === "active") entry.taskActive += row._count;
          }
        }

        for (const row of upcomingGroups) {
          if (!row.projectId) continue;
          const entry = statsMap.get(row.projectId);
          if (entry) entry.upcomingDue = row._count;
        }

        const withStats = projects.map((p) => {
          const s = statsMap.get(p.id) ?? {
            itemCount: 0,
            taskTotal: 0,
            taskDone: 0,
            taskActive: 0,
            upcomingDue: 0,
          };
          return {
            ...p,
            ...s,
          };
        });

        return ok({ projects: withStats });
      },
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, createProjectSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }

        const project = await db.project.create({
          data: parsed.data,
          include: { domain: true },
        });
        return ok(project);
      },
    },
  },
});
