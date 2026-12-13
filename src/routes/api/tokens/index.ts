import { createFileRoute } from "@tanstack/react-router";
import { bad, ok, parseBody } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createApiToken, listApiTokens } from "@/lib/services/api-tokens";
import { createApiTokenSchema } from "@/lib/validators";

// GET /api/tokens
export async function GET(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const tokens = await listApiTokens();
  return ok({ tokens });
}

// POST /api/tokens
export async function POST(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: false });
  if (!auth) return bad("Unauthorized", 401);

  const body = await parseBody(request);
  const parsed = createApiTokenSchema.safeParse(body);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid token payload", 400);
  }

  const { token, rawToken } = await createApiToken(parsed.data.name, parsed.data.scope);
  return ok({ token, rawToken }, { status: 201 });
}

export const Route = createFileRoute("/api/tokens/")({
  server: {
    handlers: {
      GET: async ({ request }) => GET(request),
      POST: async ({ request }) => POST(request),
    },
  },
});
