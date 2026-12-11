import { db } from "@/lib/db";
import { ok, bad, parseValidatedBody } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import { updateProfileSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// PATCH /api/auth/profile
export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth) return bad("Unauthorized", 401);

  const parsed = await parseValidatedBody(req, updateProfileSchema);
  if (!parsed.success) {
    return bad(parsed.error);
  }
  const { name } = parsed.data;

  await db.user.update({
    where: { id: auth.userId },
    data: { name: name ? name : null },
  });

  return ok({ success: true });
}
