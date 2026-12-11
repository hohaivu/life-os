import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok } from "@/lib/api";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      // GET /api/health — public health check for container orchestration
      GET: async () => {
        try {
          await db.$queryRaw`SELECT 1`;
          return ok({ status: "ok", timestamp: new Date().toISOString() });
        } catch {
          return ok({ status: "error", db: "unavailable" }, { status: 503 });
        }
      },
    },
  },
});
