import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { getMonthlyFinanceSummary } from "@/lib/services/finance";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/finance/summary?month=YYYY-MM
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const month = req.nextUrl.searchParams.get("month") || undefined;
  const summary = await getMonthlyFinanceSummary(month, auth.via === "session" ? auth.userId : undefined);
  return ok(summary);
}
