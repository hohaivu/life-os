import type { NextRequest } from "next/server";
import { bad, ok, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createApiToken, listApiTokens } from "@/lib/services/api-tokens";
import { createApiTokenSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/tokens
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const tokens = await listApiTokens();
  return ok({ tokens });
}

// POST /api/tokens
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
  const parsed = createApiTokenSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid token payload", 400);
  }

  const { token, rawToken } = await createApiToken(parsed.data.name);
  return ok({ token, rawToken }, { status: 201 });
}
