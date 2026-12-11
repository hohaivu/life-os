import { createFileRoute } from "@tanstack/react-router";
import { bad, notFound, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { revokeApiToken } from "@/lib/services/api-tokens";

// DELETE /api/tokens/[id]
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> | { id: string } },
): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const { id } = await ctx.params;
  const token = await revokeApiToken(id);
  if (!token) return notFound("API token not found");

  return ok({ token });
}

export const Route = createFileRoute("/api/tokens/$id")({
  server: {
    handlers: {
      DELETE: async ({ request, params }) => DELETE(request, { params }),
    },
  },
});
