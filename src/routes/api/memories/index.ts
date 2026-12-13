import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getAddressForm, observeMemory, toMemoryDto } from "@/lib/services/user-memory";
import { createMemorySchema } from "@/lib/validators";

// GET /api/memories
export async function GET(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const rows = await db.userMemory.findMany({ orderBy: { updatedAt: "desc" } });
  const now = new Date();
  return ok({
    memories: rows.map((m) => toMemoryDto(m, now)),
    addressForm: getAddressForm(rows),
  });
}

// POST /api/memories
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const parsed = createMemorySchema.safeParse(await parseBody(request));
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid memory payload", 400);
  }

  const memory = await observeMemory({ ...parsed.data, source: "explicit" });
  return ok({ memory: toMemoryDto(memory) }, { status: 201 });
}

export const Route = createFileRoute("/api/memories/")({
  server: {
    handlers: {
      GET: async ({ request }) => GET(request),
      POST: async ({ request }) => POST(request),
    },
  },
});
