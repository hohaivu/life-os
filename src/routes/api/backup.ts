import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { backupPayloadSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/backup")({
  server: {
    handlers: {
      // GET /api/backup — full database export as JSON
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const [domains, projects, items, links, tags, reviews, habitLogs] = await Promise.all([
          db.domain.findMany(),
          db.project.findMany(),
          db.item.findMany({ include: { tags: { include: { tag: true } } } }),
          db.link.findMany(),
          db.tag.findMany(),
          db.review.findMany(),
          db.habitLog.findMany(),
        ]);

        return ok({
          version: 1,
          exportedAt: new Date().toISOString(),
          domains,
          projects,
          items: items.map((i) => ({ ...i, metadata: i.metadata })),
          links,
          tags,
          reviews,
          habitLogs,
        });
      },

      // POST /api/backup — restore from JSON backup inside an atomic transaction
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, backupPayloadSchema);
        if (!parsed.success) return bad("Invalid backup file");
        const body = parsed.data;

        try {
          await db.$transaction(async (tx) => {
            // Clear existing data (except users)
            await tx.habitLog.deleteMany();
            await tx.reviewItem.deleteMany();
            await tx.review.deleteMany();
            await tx.link.deleteMany();
            await tx.tagOnItem.deleteMany();
            await tx.tag.deleteMany();
            await tx.item.deleteMany();
            await tx.project.deleteMany();
            await tx.domain.deleteMany();

            if (body.domains) {
              for (const d of body.domains) {
                await tx.domain.create({ data: d });
              }
            }

            if (body.tags) {
              for (const t of body.tags) {
                await tx.tag.create({ data: t });
              }
            }

            if (body.projects) {
              for (const p of body.projects) {
                await tx.project.create({ data: p });
              }
            }

            if (body.items) {
              for (const i of body.items) {
                await tx.item.create({ data: i });
              }
            }

            if (body.links) {
              for (const l of body.links) {
                await tx.link.create({ data: l });
              }
            }

            if (body.reviews) {
              for (const r of body.reviews) {
                await tx.review.create({ data: r });
              }
            }

            if (body.habitLogs) {
              for (const h of body.habitLogs) {
                await tx.habitLog.create({ data: h });
              }
            }
          });

          return ok({ success: true, message: "Backup restored successfully" });
        } catch (e) {
          return bad(`Restore failed: ${getErrorMessage(e)}`, 500);
        }
      },
    },
  },
});
