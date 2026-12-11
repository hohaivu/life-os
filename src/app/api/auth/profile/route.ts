import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import { updateProfileSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// PATCH /api/auth/profile
export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth) return bad("Unauthorized", 401);

  const rawBody = await parseBody<unknown>(req);
  const parsed = updateProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid profile payload");
  }
  const { name } = parsed.data;

  await db.user.update({
    where: { id: auth.userId },
    data: { name: name ? name : null },
  });

  return ok({ success: true });
}
