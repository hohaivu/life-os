import type { Prisma } from "@prisma/client";
import { createFileRoute } from "@tanstack/react-router";
import { bad, getSearchParams, ok, parseStringArray, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createReviewSchema } from "@/lib/validators";

// GET /api/reviews?type=daily|weekly
// POST /api/reviews
export const Route = createFileRoute("/api/reviews/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const sp = getSearchParams(request);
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
      },
      POST: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const parsed = await parseValidatedBody(request, createReviewSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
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
      },
    },
  },
});
