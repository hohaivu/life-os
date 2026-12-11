import { db } from "@/lib/db";
import { getErrorMessage } from "@/lib/api";
import { ok, bad } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/reset-db — clears all data except users (dev only)
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  if (process.env.NODE_ENV === "production") {
    return bad("Database reset is disabled in production", 403);
  }

  try {
    await db.habitLog.deleteMany();
    await db.reviewItem.deleteMany();
    await db.review.deleteMany();
    await db.link.deleteMany();
    await db.tagOnItem.deleteMany();
    await db.tag.deleteMany();
    await db.item.deleteMany();
    await db.project.deleteMany();
    await db.domain.deleteMany();
    await db.setting.deleteMany();

    return ok({ success: true, message: "All data cleared. Users preserved." });
  } catch (e: unknown) {
    return bad(`Reset failed: ${getErrorMessage(e)}`, 500);
  }
}
