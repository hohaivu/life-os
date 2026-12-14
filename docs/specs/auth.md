# Auth

The auth domain protects the life-os app. life-os is a single-user app for its owner. Read this page to find the login rules and the registration policy.

## Terms

- **Owner**: the only User account. It is the first account that registers.
- **Session**: a cookie that proves a login. App pages require a session.
- **API token**: a Bearer token that authenticates a request to a data API. Only endpoints that support it accept it.
- **Token scope**: each API token has a scope, `full` or `read`. Existing tokens and tokens created without a choice are `full`. The scope type `API_TOKEN_SCOPES` is in `src/lib/validators.ts`.

## Token scope rules

- A `read` token is accepted only on GET and HEAD for REST data APIs. Any other method is rejected as unauthorized (`src/lib/auth.ts` `requireAuth`).
- `/api/mcp` opts out of the method rule (`scopeEnforcedByHandler`). It enforces scope per tool instead.
- On `/api/mcp`, a `read` token sees and calls only the tools marked read-only (`src/lib/mcp/tool-meta.ts` `isToolAllowed`, `MCP_TOOL_ANNOTATIONS`). A session or `full` token sees every tool.
- A rejected read-token write returns 401, not 403. Reason: no route changes are needed.
- Reason for the read-only rule: a `read` token must not change data.

## Origin rules for `/api/mcp`

- `/api/mcp` sends no CORS headers.
- A request whose `Origin` hostname is not the request host or the `APP_BASE_URL` host gets HTTP 403 before auth (`src/routes/api/mcp.ts`, SDK `originValidationResponse`).
- A request without `Origin` passes. Desktop and CLI MCP clients are unaffected.
- Reason: the app has one user and no cross-site browser client.

## Registration policy

- `POST /api/auth/register` creates the owner account only.
- The route returns HTTP 403 when a User row exists. It creates no user.
- The route creates the first account when the User table is empty.
- Reason: the app has one user, so open registration is not allowed.

## Login policy

- Login stays required for every app page.
- Data APIs accept a session or a valid API token. Endpoints without token support accept only a session.
- The landing page `/` and the login and register routes need no session.
- `/api/mcp` skips the route guard. Its handler accepts a session or an API token.
- Sign-in uses email and password. Optional 2FA (TOTP) and QR code login also apply.
- Unauthenticated requests to data APIs are rejected.
- Reason: the owner data must stay private.

## Entry points

| Entry point               | Code                              | Purpose                                                                                        |
| ------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `POST /api/auth/register` | `src/routes/api/auth/register.ts` | Creates the owner account once.                                                                |
| `POST /api/auth/login`    | `src/routes/api/auth/login.ts`    | Starts a session for the owner.                                                                |
| Route guard               | `src/lib/auth-middleware.ts`      | Requires a session for app pages and `/api/` routes. Passes Bearer token requests to handlers. |
| `POST /api/tokens`        | `src/routes/api/tokens/index.ts`  | Creates a token with a name and a scope. Session only.                                         |
| `/api/mcp`                | `src/routes/api/mcp.ts`           | Serves MCP tools, resources, and prompts. Checks `Origin` before auth.                         |

## Related decisions

- `docs/decisions/2026-12-14-mcp-origin-and-token-scopes.md`
