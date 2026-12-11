import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { ok, bad } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { syncGoogleCalendar } from "@/lib/calendar/google-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isValidCronBearer(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const token = match[1].trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// POST /api/integrations/google/sync
export async function POST(req: NextRequest) {
  const isCron = isValidCronBearer(req);
  const auth = isCron ? null : await requireAuth(req, { allowApiToken: true });
  if (!isCron && !auth) {
    return bad("Unauthorized", 401);
  }

  const userId = auth?.via === "session" ? auth.userId : undefined;
  const result = await syncGoogleCalendar(userId);
  return ok(result);
}
