import { db } from "@/lib/db";
import { ok, bad, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createReviewSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// GET /api/reviews?type=daily|weekly
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const sp = req.nextUrl.searchParams;
  const where: any = {};
  if (sp.get("type")) where.type = sp.get("type");
  const reviews = await db.review.findMany({
    where,
    orderBy: { date: "desc" },
    take: 50,
  });
  const parsed = reviews.map((r) => ({
    ...r,
    priorities: r.priorities ? safeParse(r.priorities) : null,
  }));
  return ok({ reviews: parsed });
}

// POST /api/reviews
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowApiToken: true });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(req);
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
  return ok(review);
}

function safeParse(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}
