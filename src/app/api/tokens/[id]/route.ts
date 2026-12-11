import type { NextRequest } from "next/server";
import { bad, notFound, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { revokeApiToken } from "@/lib/services/api-tokens";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// DELETE /api/tokens/[id]
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(req, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await context.params;
  const token = await revokeApiToken(id);
  if (!token) return notFound("API token not found");

  return ok({ token });
}
