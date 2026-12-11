import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseStringArray, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { updateReviewSchema } from "@/lib/validators";

export const Route = createFileRoute("/api/reviews/$id")({
  server: {
    handlers: {
      PATCH: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        const parsed = await parseValidatedBody(request, updateReviewSchema);
        if (!parsed.success) {
          return bad(parsed.error, 400);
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
      },
      DELETE: async ({ request, params }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const { id } = params;
        await db.review.delete({ where: { id } }).catch(() => {});
        return ok({ deleted: true });
      },
    },
  },
});
