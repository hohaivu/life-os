import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseValidatedBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import {
  getAddressForm,
  listMemories,
  observeMemory,
  toMemoryDTO,
} from "@/lib/services/user-memory";
import { createMemorySchema } from "@/lib/validators";

// GET /api/memories
export async function GET(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const rows = await listMemories();
  const now = new Date();
  return ok({
    memories: rows.map((m) => toMemoryDTO(m, now)),
    addressForm: getAddressForm(rows),
  });
}

// POST /api/memories
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const parsed = await parseValidatedBody(request, createMemorySchema, "Invalid memory payload");
  if (!parsed.success) return bad(parsed.error, 400);

  const memory = await observeMemory({ ...parsed.data, source: "explicit" });
  return ok({ memory: toMemoryDTO(memory) }, { status: 201 });
}

export const Route = createFileRoute("/api/memories/")({
  server: {
    handlers: {
      GET: async ({ request }) => GET(request),
      POST: async ({ request }) => POST(request),
    },
  },
});
