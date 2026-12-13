// Life OS — shared server-side helpers
import type { z } from "zod";
import type { ItemMetadata, JsonValue } from "@/types/life-os";

export interface SerializeCookieOptions {
  httpOnly?: boolean;
  sameSite?: "lax" | "strict" | "none";
  secure?: boolean;
  path?: string;
  maxAge?: number;
}

export function ok<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export function bad(msg: string, status = 400): Response {
  return Response.json({ error: msg }, { status });
}

export function notFound(msg = "Not found"): Response {
  return Response.json({ error: msg }, { status: 404 });
}

export function getSearchParams(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

export function getRequestOrigin(req: Request): string {
  const forwardedHost = req.headers.get("x-forwarded-host");
  const host = forwardedHost || req.headers.get("host");
  if (host) {
    const cleanHost = host.split(",")[0].trim();
    const forwardedProto = req.headers.get("x-forwarded-proto");
    const proto = forwardedProto
      ? forwardedProto.split(",")[0].trim()
      : new URL(req.url).protocol.replace(/:$/, "");
    return `${proto}://${cleanHost}`;
  }
  return new URL(req.url).origin;
}

export function getCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const rawValue = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

export function serializeCookie(
  name: string,
  value: string,
  opts?: SerializeCookieOptions,
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts?.path ?? "/"}`);
  if (opts?.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  }
  if (opts?.httpOnly) {
    parts.push("HttpOnly");
  }
  if (opts?.sameSite) {
    const sameSiteMap = { lax: "Lax", strict: "Strict", none: "None" } as const;
    parts.push(`SameSite=${sameSiteMap[opts.sameSite]}`);
  }
  if (opts?.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function redirect(url: string | URL, status = 307, headers?: HeadersInit): Response {
  const outHeaders = new Headers(headers);
  outHeaders.set("Location", url instanceof URL ? url.toString() : url);
  return new Response(null, { status, headers: outHeaders });
}

export function getErrorMessage(err: unknown, fallback = "Unexpected error"): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

export function isPrismaErrorCode(err: unknown, code: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === code
  );
}

export function extractJsonErrorMessage(raw: string): string | null {
  const parsed = parseJsonObject<{ error?: unknown; message?: unknown }>(raw.trim());
  if (typeof parsed?.error === "string" && parsed.error.trim()) return parsed.error.trim();
  if (typeof parsed?.message === "string" && parsed.message.trim()) return parsed.message.trim();
  return null;
}

export function parseJsonObject<M = ItemMetadata>(raw: string | null | undefined): M | null {
  if (!raw) return null;
  try {
    const parsed: JsonValue = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as M) : null;
  } catch {
    return null;
  }
}

export function parseItemMetadata(
  metadata: string | ItemMetadata | null | undefined,
): ItemMetadata | null {
  if (!metadata) return null;
  if (typeof metadata === "string") {
    return parseJsonObject<ItemMetadata>(metadata);
  }
  return typeof metadata === "object" && !Array.isArray(metadata) ? metadata : null;
}

export function mergeDefinedMetadata<T extends object>(
  base: T | null | undefined,
  patch: Partial<T>,
): T {
  const result: Record<string, unknown> = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as T;
}

export function parseStringArray(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const parsed: JsonValue = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null;
  } catch {
    return null;
  }
}

// Parse JSON body safely
export async function parseBody<T = JsonValue>(req: Request): Promise<T> {
  try {
    const text = await req.text();
    if (!text) return {} as T;
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

export async function parseValidatedBody<T>(
  req: Request,
  schema: z.ZodType<T>,
  fallbackError = "Invalid request payload",
): Promise<{ success: true; data: T } | { success: false; error: string }> {
  const raw = await parseBody(req);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || fallbackError,
    };
  }
  return { success: true, data: parsed.data };
}

export function parseMeta<T extends { metadata?: string | null }, M = ItemMetadata>(
  item: T,
): Omit<T, "metadata"> & { metadata: M | null };
export function parseMeta<T extends { metadata?: string | null }, M = ItemMetadata>(
  item: T | null,
): (Omit<T, "metadata"> & { metadata: M | null }) | null;
export function parseMeta<T extends { metadata?: string | null }, M = ItemMetadata>(
  item: T | null | undefined,
): (Omit<T, "metadata"> & { metadata: M | null }) | null | undefined;
export function parseMeta<T extends { metadata?: string | null }, M = ItemMetadata>(
  item: T | null | undefined,
) {
  if (!item) return item;
  return { ...item, metadata: parseJsonObject<M>(item.metadata) };
}

export function parseListMeta<T extends { metadata?: string | null }, M = ItemMetadata>(
  items: T[],
): Array<Omit<T, "metadata"> & { metadata: M | null }> {
  return items.map((item) => parseMeta<T, M>(item));
}
