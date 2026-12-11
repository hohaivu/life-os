import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTagSchema } from "@/lib/validators";

// GET /api/tags
// POST /api/tags
export const Route = createFileRoute("/api/tags")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const tags = await db.tag.findMany({
          orderBy: { name: "asc" },
          include: { _count: { select: { items: true } } },
        });
        return ok({ tags });
      },
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, createTagSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
        }
        const tag = await db.tag.upsert({
          where: { name: parsed.data.name },
          update: { color: parsed.data.color },
          create: { name: parsed.data.name, color: parsed.data.color || "#71717a" },
        });
        return ok(tag);
      },
    },
  },
});
