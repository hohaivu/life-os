import { createFileRoute } from "@tanstack/react-router";
import { ok } from "@/lib/api";
import { buildSessionCookie } from "@/lib/auth";

// POST /api/auth/logout
export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: async () => {
        const res = ok({ loggedOut: true });
        res.headers.set("Set-Cookie", buildSessionCookie("", 0));
        return res;
      },
    },
  },
});
