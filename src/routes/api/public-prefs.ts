import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { ok, parseJsonObject } from "@/lib/api";

export const Route = createFileRoute("/api/public-prefs")({
  server: {
    handlers: {
      // GET /api/public-prefs — returns non-sensitive preferences (no auth required)
      GET: async () => {
        // Check if any user has QR login disabled
        const settings = await db.setting.findMany();
        let qrLoginEnabled = true;
        for (const s of settings) {
          if (s.id.startsWith("prefs-")) {
            const prefs = parseJsonObject<{ qrLoginEnabled?: boolean }>(s.value);
            if (prefs?.qrLoginEnabled === false) {
              qrLoginEnabled = false;
              break;
            }
          }
        }

        return ok({ qrLoginEnabled });
      },
    },
  },
});
