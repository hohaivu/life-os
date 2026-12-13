import { createFileRoute } from "@tanstack/react-router";
import { bad, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadUserTimezone, toIsoOrNull } from "@/lib/services/life";
import {
  loadNextTaskCandidates,
  type NextTaskCandidate,
  pickMainAndLight,
} from "@/lib/services/next-task";

function serializeNextTask(task: NextTaskCandidate | null) {
  if (!task) return null;
  return {
    id: task.id,
    title: task.title,
    dueDate: toIsoOrNull(task.dueDate),
    priority: task.priority,
    energy: task.energy,
    durationMinutes: task.durationMinutes,
    rescheduleCount: task.rescheduleCount,
    commitment: task.commitment,
    hardDeadline: task.hardDeadline,
    promisedTo: task.promisedTo,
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
