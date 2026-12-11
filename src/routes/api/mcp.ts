import { createFileRoute } from "@tanstack/react-router";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createLifeOsMcpServer } from "@/lib/mcp/server";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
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
    let targetUserId = userId && userId !== "api-token" ? userId : undefined;
    if (!targetUserId) {
      const primaryUser = await db.user.findFirst({
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      targetUserId = primaryUser?.id;
    }

    const setting = targetUserId
      ? await db.setting.findUnique({ where: { id: `prefs-${targetUserId}` } })
      : null;

    if (setting?.value) {
      const parsed = JSON.parse(setting.value) as {
        timezone?: unknown;
        currency?: unknown;
      };
      return {
        timezone: getEffectiveTimezone(
          typeof parsed.timezone === "string" ? parsed.timezone : undefined,
        ),
        defaultCurrency: parsed.currency === "USD" ? "USD" : "VND",
      };
    }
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
      headers: {
        ...CORS_HEADERS,
        Allow: "POST, OPTIONS",
      },
    },
  );
}

export async function OPTIONS(_request?: Request): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAuth(request, { allowApiToken: true });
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
        headers: {
          ...CORS_HEADERS,
          "WWW-Authenticate": 'Bearer realm="life-os-mcp"',
        },
      },
    );
  }

  const prefs = await loadMcpPreferences(auth.userId);
  const server = createLifeOsMcpServer({
    tokenId: auth.tokenId,
    defaultCurrency: prefs.defaultCurrency,
    timezone: prefs.timezone,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const normalizedReq = await normalizePostRequest(request);
    const res = await transport.handleRequest(normalizedReq);
    return withCors(res);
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
