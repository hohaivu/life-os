import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/actions?status=pending
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const statusParam = req.nextUrl.searchParams.get("status")?.trim() || "pending";
  const where = statusParam === "all" ? {} : { status: statusParam };

  const actions = await db.pendingAction.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return ok({ actions });
}
