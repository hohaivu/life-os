import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

// GET /api/domains
export async function GET(req: Request) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const domains = await db.domain.findMany({ orderBy: { order: "asc" } });
  return ok({ domains });
}
