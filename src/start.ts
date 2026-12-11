import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { checkRequestAuth } from "@/lib/auth-middleware";

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

const authRequestMiddleware = createMiddleware({ type: "request" }).server(
  async ({ request, next }) => {
    const blocked = await checkRequestAuth(request);
    if (blocked) return blocked;
    return next();
  },
);

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware, authRequestMiddleware],
}));
