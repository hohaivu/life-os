import { db } from "@/lib/db";
import { ok, bad, parseBody, parseMeta, parseListMeta } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { quickCaptureSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/inbox — all items in inbox status
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const items = await db.item.findMany({
    where: { status: "inbox" },
    orderBy: { createdAt: "desc" },
    include: { tags: { include: { tag: true } }, domain: true, project: { select: { id: true, name: true, color: true } } },
  });
  return ok({ items: parseListMeta(items) });
}

// POST /api/inbox — quick capture. Minimal fields; defaults to inbox note/task.
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const rawBody = await parseBody<unknown>(req);
  const parsed = quickCaptureSchema.safeParse(rawBody);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "title required", 400);
  }

  const { title: rawTitle, text, type, content, domainId, projectId, metadata } = parsed.data;
  const title = (rawTitle || text || "").trim();
  const serializedMetadata =
    metadata === undefined || metadata === null
      ? undefined
      : typeof metadata === "string"
        ? metadata
        : JSON.stringify(metadata);

  const item = await db.item.create({
    data: {
      title,
      type: type || "note",
      status: "inbox",
      content: content ?? null,
      domainId: domainId ?? null,
      projectId: projectId ?? null,
      ...(serializedMetadata !== undefined ? { metadata: serializedMetadata } : {}),
    },
    include: { domain: true, project: { select: { id: true, name: true, color: true } } },
  });
  return ok(parseMeta(item));
}
