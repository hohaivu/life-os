import { createFileRoute } from "@tanstack/react-router";
import {
  originValidationResponse,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { getRequestOrigin } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { createLifeOsMcpServer } from "@/lib/mcp/server";
import { loadStoredPrefs } from "@/lib/services/preferences";

/** Own host plus APP_BASE_URL's host; requests without Origin (desktop/CLI clients) always pass. */
function originRejection(request: Request): Response | undefined {
  const allowed = [new URL(getRequestOrigin(request)).hostname];
  if (process.env.APP_BASE_URL) {
    try {
      allowed.push(new URL(process.env.APP_BASE_URL).hostname);
    } catch {
      // Unparseable APP_BASE_URL: own host only
    }
  }
  return originValidationResponse(request, allowed);
}

async function normalizePostRequest(req: Request): Promise<Request> {
  const accept = req.headers.get("accept") ?? "";
  if (accept.includes("application/json") && accept.includes("text/event-stream")) {
    return req;
  }
  if (accept && !accept.includes("*/*") && !accept.includes("application/json")) {
    return req;
  }

  const headers = new Headers(req.headers);
  headers.set("accept", "application/json, text/event-stream");
  const body = await req.arrayBuffer();
  return new Request(req.url, {
    method: req.method,
    headers,
    body,
  });
}

async function loadMcpPreferences(userId?: string): Promise<{
  timezone: string;
  defaultCurrency: "VND" | "USD";
}> {
  try {
    const prefs = await loadStoredPrefs(userId);
    return {
      timezone: getEffectiveTimezone(
        typeof prefs.timezone === "string" ? prefs.timezone : undefined,
      ),
      defaultCurrency: prefs.currency === "USD" ? "USD" : "VND",
    };
  } catch {
    // Fall back to defaults when preferences are unavailable
  }

  return {
    timezone: getEffectiveTimezone(),
    defaultCurrency: "VND",
  };
}

function methodNotAllowedResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Life OS MCP runs in stateless Streamable HTTP POST mode.",
      },
      id: null,
    },
    {
      status: 405,
      headers: { Allow: "POST, OPTIONS" },
    },
  );
}

export async function OPTIONS(request: Request): Promise<Response> {
  return (
    originRejection(request) ??
    new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } })
  );
}

export async function POST(request: Request): Promise<Response> {
  const rejected = originRejection(request);
  if (rejected) return rejected;

  const auth = await requireAuth(request, { allowApiToken: true, scopeEnforcedByHandler: true });
  if (!auth) {
    return Response.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Unauthorized. Provide Authorization: Bearer <API_TOKEN>.",
        },
        id: null,
      },
      {
        status: 401,
        headers: { "WWW-Authenticate": 'Bearer realm="life-os-mcp"' },
      },
    );
  }

  const prefs = await loadMcpPreferences(auth.userId);
  const server = createLifeOsMcpServer({
    tokenId: auth.tokenId,
    defaultCurrency: prefs.defaultCurrency,
    timezone: prefs.timezone,
    scope: auth.scope,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const normalizedReq = await normalizePostRequest(request);
    const res = await transport.handleRequest(normalizedReq);
    return res;
  } finally {
    await Promise.allSettled([transport.close(), server.close()]);
  }
}

export async function GET(_request?: Request): Promise<Response> {
  return methodNotAllowedResponse();
}

export async function DELETE(_request?: Request): Promise<Response> {
  return methodNotAllowedResponse();
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => OPTIONS(request),
      GET: async ({ request }) => GET(request),
      POST: async ({ request }) => POST(request),
      DELETE: async ({ request }) => DELETE(request),
    },
  },
});
