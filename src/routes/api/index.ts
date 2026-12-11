import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";

export const Route = createFileRoute("/api/")({
  server: {
    handlers: {
      GET: async () => ok({ message: "Hello, world!" }),
    },
  },
});
