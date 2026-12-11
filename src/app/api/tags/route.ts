import { db } from "@/lib/db";
import { ok, bad, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createTagSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/tags
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const tags = await db.tag.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { items: true } } },
  });
  return ok({ tags });
}

// POST /api/tags
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const parsed = await parseValidatedBody(req, createTagSchema);
  if (!parsed.success) {
    return bad(parsed.error, 400);
  }
  const tag = await db.tag.upsert({
    where: { name: parsed.data.name },
    update: { color: parsed.data.color },
    create: { name: parsed.data.name, color: parsed.data.color || "#71717a" },
  });
  return ok(tag);
}
