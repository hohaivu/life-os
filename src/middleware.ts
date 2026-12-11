import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const DEV_SESSION_SECRET = "lifeos-dev-secret-change-in-production";

const PUBLIC_EXACT_ROUTES = ["/"];
const PUBLIC_PREFIX_ROUTES = [
  "/login",
  "/api/health",
  "/api/public-prefs",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/auth/status",
  "/api/auth/session",
  "/api/auth/qr-login",
  "/api/slack/events",
  "/api/slack/interactions",
  "/api/cron",
  "/api/integrations/google/callback",
  "/api/integrations/google/sync",
  "/api/mcp",
];

const PENDING_2FA_ALLOWED_PREFIXES = [
  "/login",
  "/api/auth/verify",
  "/api/auth/setup-2fa",
  "/api/auth/status",
  "/api/auth/session",
  "/api/auth/logout",
];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

function isPublicRoute(pathname: string): boolean {
  if (PUBLIC_EXACT_ROUTES.includes(pathname)) return true;
  return PUBLIC_PREFIX_ROUTES.some((route) => matchesPrefix(pathname, route));
}

function isPending2FAAllowed(pathname: string): boolean {
  return PENDING_2FA_ALLOWED_PREFIXES.some((route) => matchesPrefix(pathname, route));
}

function extractSessionToken(req: NextRequest): string | null {
  const fromCookies = req.cookies?.get?.("lifeos-session")?.value;
  if (fromCookies) return fromCookies;
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(/(?:^|;\s*)lifeos-session=([^;]+)/);
  return match ? match[1] : null;
}

export interface EdgeSessionPayload {
  userId: string;
  email?: string;
  twoFactorVerified: boolean;
  createdAt?: number;
  expiresAt: number;
}

export async function verifySessionEdge(token: string): Promise<EdgeSessionPayload | null> {
  try {
    const secret = process.env.SESSION_SECRET;
    if (process.env.NODE_ENV === "production" && (!secret || secret === DEV_SESSION_SECRET)) {
      return null;
    }
    const effectiveSecret = secret || DEV_SESSION_SECRET;

    const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
    const binary = atob(base64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder().decode(bytes);

    const lastDot = decoded.lastIndexOf(".");
    if (lastDot === -1) return null;

    const payload = decoded.slice(0, lastDot);
    const signatureHex = decoded.slice(lastDot + 1);
    if (!/^[0-9a-f]{64}$/i.test(signatureHex)) return null;

    const sigBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      sigBytes[i] = parseInt(signatureHex.slice(i * 2, i * 2 + 2), 16);
    }

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(effectiveSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );

    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
    if (!valid) return null;

    const data = JSON.parse(payload) as EdgeSessionPayload;
    if (
      typeof data.userId !== "string" ||
      typeof data.twoFactorVerified !== "boolean" ||
      typeof data.expiresAt !== "number" ||
      Date.now() > data.expiresAt
    ) {
      return null;
    }

    return data;
  } catch {
    return null;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Allow static assets and Next.js internals
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.includes(".") ||
    pathname.startsWith("/manifest")
  ) {
    return NextResponse.next();
  }

  // Allow public routes
  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  // Pass API Bearer token requests through to route handlers for DB verification via requireAuth
  if (pathname.startsWith("/api/")) {
    const authHeader = req.headers.get("authorization") || "";
    if (/^Bearer\s+\S+/i.test(authHeader)) {
      return NextResponse.next();
    }
  }

  const token = extractSessionToken(req);
  const session = token ? await verifySessionEdge(token) : null;

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", req.url));
  }

  // Enforce 2FA completion everywhere except explicitly allowed pending-2FA routes
  if (!session.twoFactorVerified && !isPending2FAAllowed(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Two-factor verification required" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
