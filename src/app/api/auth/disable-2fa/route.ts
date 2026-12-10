import { db } from "@/lib/db";
import { ok, bad } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/auth/disable-2fa
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth) return bad("Unauthorized", 401);

  await db.user.update({
    where: { id: auth.userId },
    data: { totpSecret: null, totpVerified: false },
  });

  return ok({ success: true, message: "2FA disabled" });
}
