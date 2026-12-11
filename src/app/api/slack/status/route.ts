import type { NextRequest } from "next/server";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { getSlackStatus } from "@/lib/slack/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/slack/status
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const reqOrigin = req.nextUrl?.origin && req.nextUrl.origin !== "null" ? req.nextUrl.origin : undefined;
  const baseUrl = process.env.APP_BASE_URL?.trim() || reqOrigin;

  return ok(getSlackStatus(baseUrl));
}
