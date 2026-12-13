import { bad } from "@/lib/api";
import { requireAuth, type AuthContext } from "@/lib/auth";

export function withApiAuth<TCtx extends { request: Request } = { request: Request }>(
  handler: (ctx: TCtx & { auth: AuthContext }) => Promise<Response> | Response,
  opts: { allowApiToken?: boolean; allowPending2FA?: boolean } = { allowApiToken: true },
): (ctx: TCtx) => Promise<Response> {
  return async (ctx) => {
    const auth = await requireAuth(ctx.request, opts);
    if (!auth) return bad("Unauthorized", 401);
    return handler({ ...ctx, auth });
  };
}

export function withApiAuthParams<TParams = { id: string }>(
  handler: (
    ctx: { request: Request; params: TParams } & { auth: AuthContext },
  ) => Promise<Response> | Response,
  opts?: { allowApiToken?: boolean; allowPending2FA?: boolean },
) {
  return withApiAuth<{ request: Request; params: TParams }>(handler, opts);
}
