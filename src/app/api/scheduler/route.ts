import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { runScheduler } from "@/lib/services/scheduler";

export const dynamic = "force-dynamic";

// POST /api/scheduler — advances recurring items and computes gentle 7-day habit consistency
export async function POST(req: Request) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const result = await runScheduler();
  return ok(result);
}
