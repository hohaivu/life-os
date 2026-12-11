import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import type { CalendarDateField } from "@/types/life-os";
import { db } from "@/lib/db";
import { ok, bad, getSearchParams, parseListMeta, parseMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const Route = createFileRoute("/api/calendar")({
  server: {
    handlers: {
      // GET /api/calendar?from=ISO&to=ISO&layers=type,type
      // Aggregates anything with a date (dueDate, scheduledAt, startDate) into day buckets.
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const sp = getSearchParams(request);
        const from = sp.get("from")
          ? new Date(sp.get("from")!)
          : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
        const to = sp.get("to")
          ? new Date(sp.get("to")!)
          : new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0, 23, 59, 59);
        const layers = sp.get("layers"); // comma separated types or domain keys
        const layerMode = (sp.get("layerMode") || "type") as "type" | "domain";

        const where: Prisma.ItemWhereInput = {
          AND: [
            {
              OR: [
                { dueDate: { gte: from, lte: to } },
                { scheduledAt: { gte: from, lte: to } },
                { startDate: { gte: from, lte: to } },
              ],
            },
            { status: { not: "archived" } },
          ],
        };

        if (layers) {
          const vals = layers.split(",").filter(Boolean);
          if (vals.length > 0) {
            if (layerMode === "type") where.type = { in: vals };
            else where.domain = { key: { in: vals } };
          }
        }

        const items = await db.item.findMany({
          where,
          include: { domain: true, project: { select: { id: true, name: true, color: true } } },
          orderBy: [{ dueDate: "asc" }, { scheduledAt: "asc" }],
        });

        type ParsedCalendarItem = ReturnType<typeof parseMeta<(typeof items)[number]>> & {
          _dateField: CalendarDateField;
        };
        const days: Record<string, ParsedCalendarItem[]> = {};
        for (const it of items) {
          const parsedItem = parseMeta(it);
          const dateFields: Array<[Date | null, CalendarDateField]> = [
            [it.dueDate, "due"],
            [it.scheduledAt, "scheduled"],
            [it.startDate, "start"],
          ];
          for (const [d, field] of dateFields) {
            if (!d) continue;
            const key = new Date(d).toISOString().slice(0, 10);
            (days[key] ||= []).push({ ...parsedItem, _dateField: field });
          }
        }

        return ok({
          from: from.toISOString(),
          to: to.toISOString(),
          days,
          items: parseListMeta(items),
        });
      },
    },
  },
});
