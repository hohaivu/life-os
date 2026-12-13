import { createFileRoute } from "@tanstack/react-router";
import type { CheckIn } from "@prisma/client";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { getTodayCheckIn, recordCheckIn } from "@/lib/services/check-ins";
import { loadUserTimezone } from "@/lib/services/life";
import { createCheckInSchema } from "@/lib/validators";
import type { CheckInDTO } from "@/types/life-os";

function serializeCheckIn(row: CheckIn | null): CheckInDTO | null {
  if (!row) return null;
  return {
    id: row.id,
    energy: row.energy,
    valence: row.valence,
    createdAt: row.createdAt.toISOString(),
  };
}

export const Route = createFileRoute("/api/check-ins")({
  server: {
    handlers: {
      // GET /api/check-ins — today's newest check-in in the user's timezone, or null
      GET: withApiAuth(async ({ auth }) => {
        const timezone = await loadUserTimezone(auth.userId);
        return ok({ checkIn: serializeCheckIn(await getTodayCheckIn(timezone)) });
      }),
      // POST /api/check-ins — record one check-in { energy 1..3, valence? -2..2 }
      POST: withApiAuth(async ({ request }) => {
        const parsed = await parseValidatedBody(request, createCheckInSchema);
        if (!parsed.success) return bad(parsed.error, 400);
        return ok({ checkIn: serializeCheckIn(await recordCheckIn(parsed.data)) });
      }),
    },
  },
});
