# MCP origin check and API token scopes

## Context

The app has one owner and no cross-site browser client. `/api/mcp` answered with `Access-Control-Allow-Origin: *`, so any origin could read its responses. Every API token had full access to every data API.

## Decision

- Each API token has a scope: `full` or `read`. Existing tokens are `full`. The UI creates `full` tokens by default.
- A `read` token passes REST requests only on GET and HEAD.
- A `read` token sees and calls only the MCP tools marked read-only.
- `/api/mcp` sends no CORS headers. It accepts only its own host and the `APP_BASE_URL` host in `Origin`. A request without `Origin` passes.
- Per-route scope lists are rejected. They are too many routes to keep current.
- An environment allowlist of origins is rejected. No browser client needs one.

## Consequence

- A rejected read-token write returns 401, so no route changes are needed.
- The scope of an existing token cannot change. The owner revokes the token and creates a new one.
