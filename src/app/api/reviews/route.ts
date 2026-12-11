import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ok, bad, parseBody, parseStringArray } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createReviewSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/reviews?type=daily|weekly
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const sp = req.nextUrl.searchParams;
  const where: Prisma.ReviewWhereInput = {};
  const typeParam = sp.get("type");
  if (typeParam) where.type = typeParam;
  const reviews = await db.review.findMany({
    where,
    orderBy: { date: "desc" },
    take: 50,
  });
  const parsed = reviews.map((r) => ({
    ...r,
    priorities: parseStringArray(r.priorities),
  }));
  return ok({ reviews: parsed });
}

// POST /api/reviews
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody<unknown>(req);
  const parsed = createReviewSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid review payload", 400);
  }

  const { priorities, date, ...rest } = parsed.data;
  const review = await db.review.create({
    data: {
      ...rest,
      date: date ?? new Date(),
      status: rest.status || "completed",
      priorities: priorities
        ? typeof priorities === "string"
          ? priorities
          : JSON.stringify(priorities)
        : null,
    },
  });
  return ok({
    ...review,
    priorities: parseStringArray(review.priorities),
  });
}
