import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ok, bad, getErrorMessage, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { backupPayloadSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

function omitKeys<T>(record: Record<string, unknown>, keys: ReadonlyArray<string>): T {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (!keys.includes(k)) copy[k] = v;
  }
  return copy as T;
}

// GET /api/backup — full database export as JSON
export async function GET(req: Request) {
  const auth = await requireAuth(req, { allowApiToken: true });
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
}

// POST /api/backup — restore from JSON backup inside an atomic transaction
export async function POST(req: Request) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const rawBody = await parseBody<unknown>(req);
  const parsed = backupPayloadSchema.safeParse(rawBody);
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
          await tx.domain.create({
            data: omitKeys<Prisma.DomainUncheckedCreateInput>(d, ["items", "projects"]),
          });
        }
      }

      if (body.tags) {
        for (const t of body.tags) {
          await tx.tag.create({
            data: omitKeys<Prisma.TagUncheckedCreateInput>(t, ["items"]),
          });
        }
      }

      if (body.projects) {
        for (const p of body.projects) {
          await tx.project.create({
            data: omitKeys<Prisma.ProjectUncheckedCreateInput>(p, ["items", "domain"]),
          });
        }
      }

      if (body.items) {
        for (const i of body.items) {
          await tx.item.create({
            data: omitKeys<Prisma.ItemUncheckedCreateInput>(i, ["tags", "domain", "project"]),
          });
        }
      }

      if (body.links) {
        for (const l of body.links) {
          await tx.link.create({ data: omitKeys<Prisma.LinkUncheckedCreateInput>(l, []) });
        }
      }

      if (body.reviews) {
        for (const r of body.reviews) {
          await tx.review.create({
            data: omitKeys<Prisma.ReviewUncheckedCreateInput>(r, ["items"]),
          });
        }
      }

      if (body.habitLogs) {
        for (const h of body.habitLogs) {
          await tx.habitLog.create({
            data: omitKeys<Prisma.HabitLogUncheckedCreateInput>(h, []),
          });
        }
      }
    });

    return ok({ success: true, message: "Backup restored successfully" });
  } catch (e: unknown) {
    return bad(`Restore failed: ${getErrorMessage(e)}`, 500);
  }
}
