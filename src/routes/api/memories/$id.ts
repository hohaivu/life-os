import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { deleteMemory, toMemoryDTO, updateMemoryByOwner } from "@/lib/services/user-memory";
import { updateMemorySchema } from "@/lib/validators";

type Ctx = { params: Promise<{ id: string }> | { id: string } };

// PATCH /api/memories/[id]
export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const parsed = updateMemorySchema.safeParse(await parseBody(request));
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid memory payload", 400);
  }

  const { id } = await ctx.params;
  const memory = await updateMemoryByOwner(id, parsed.data);
  if (!memory) return notFound("Memory not found");

  return ok({ memory: toMemoryDTO(memory) });
}

// DELETE /api/memories/[id]
export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  if (!(await deleteMemory(id))) return notFound("Memory not found");

  return ok({ deleted: true });
}

export const Route = createFileRoute("/api/memories/$id")({
  server: {
    handlers: {
      PATCH: async ({ request, params }) => PATCH(request, { params }),
      DELETE: async ({ request, params }) => DELETE(request, { params }),
    },
  },
});
