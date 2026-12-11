import { db } from "@/lib/db";
import { ok, bad, parseBody, parseStringArray } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { updateReviewSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const body = await parseBody<unknown>(req);
  const parsed = updateReviewSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid review update payload", 400);
  }

  const { priorities, ...rest } = parsed.data;
  const serializedPriorities =
    priorities === undefined
      ? undefined
      : priorities === null
        ? null
        : typeof priorities === "string"
          ? priorities
          : JSON.stringify(priorities);

  const review = await db.review.update({
    where: { id },
    data: {
      ...rest,
      ...(serializedPriorities !== undefined ? { priorities: serializedPriorities } : {}),
    },
  });
  return ok({
    ...review,
    priorities: parseStringArray(review.priorities),
  });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  await db.review.delete({ where: { id } }).catch(() => {});
  return ok({ deleted: true });
}
