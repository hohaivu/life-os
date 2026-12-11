import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// DELETE /api/integrations/google/disconnect
export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  if (auth.via === "session") {
    await db.calendarSyncState.deleteMany({ where: { userId: auth.userId } });
  } else {
    await db.calendarSyncState.deleteMany({});
  }

  return ok({ ok: true });
}
