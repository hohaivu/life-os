import type { NextRequest } from "next/server";
import { ok, bad, notFound, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { resolvePendingActionSchema } from "@/lib/validators";
import {
  PendingActionConflictError,
  PendingActionNotFoundError,
  resolvePendingAction,
} from "@/lib/services/pending-actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// POST /api/actions/[id]/resolve
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  if (!id) return bad("Action id is required", 400);

  const rawBody = await parseBody(req);
  const parsed = resolvePendingActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid resolve payload", 400);
  }

  try {
    const resolvedBy = auth.email || auth.userId || "web";
    const resolved = await resolvePendingAction(id, {
      decision: parsed.data.decision,
      editedPayload: parsed.data.editedPayload,
      resolvedBy,
    });

    return ok(resolved);
  } catch (err) {
    if (err instanceof PendingActionNotFoundError) {
      return notFound(err.message);
    }
    if (err instanceof PendingActionConflictError) {
      return bad(err.message, 409);
    }
    const msg = err instanceof Error ? err.message : "Failed to resolve pending action";
    return bad(msg, 500);
  }
}
