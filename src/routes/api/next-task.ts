import { createFileRoute } from "@tanstack/react-router";
import { bad, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { toIsoOrNull } from "@/lib/dates";
import { db } from "@/lib/db";
import { loadUserTimezone } from "@/lib/services/life";
import {
  loadNextTaskCandidates,
  type NextTaskCandidate,
  pickMainAndLight,
} from "@/lib/services/next-task";
import type { NextTaskItemDTO } from "@/types/life-os";

function serializeNextTask(task: NextTaskCandidate | null): NextTaskItemDTO | null {
  if (!task) return null;
  return {
    ...task,
    dueDate: toIsoOrNull(task.dueDate),
    domain: task.domain ?? null,
  };
}

export const Route = createFileRoute("/api/next-task")({
  server: {
    handlers: {
      // GET /api/next-task — deterministic one main + at most one light task
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const timezone = await loadUserTimezone(auth.userId);
        const { candidates, todayStart, todayEnd } = await loadNextTaskCandidates(db, {
          now: new Date(),
          timezone,
        });
        const picked = pickMainAndLight(candidates, { todayStart, todayEnd });

        return ok({
          main: serializeNextTask(picked.main),
          light: serializeNextTask(picked.light),
          intensity: picked.intensity,
        });
      },
    },
  },
});
