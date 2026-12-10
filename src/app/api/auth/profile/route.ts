import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// PATCH /api/auth/profile
export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
  const { name } = body;

  await db.user.update({
    where: { id: auth.userId },
    data: { name: name ? String(name) : null },
  });

  return ok({ success: true });
}
