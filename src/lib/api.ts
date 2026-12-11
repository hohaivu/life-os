// Life OS — shared server-side helpers
import { NextResponse } from "next/server";
import type { z } from "zod";
import type { ItemMetadata, JsonValue } from "@/types/life-os";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function bad(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

export function notFound(msg = "Not found") {
  return NextResponse.json({ error: msg }, { status: 404 });
}

export function getErrorMessage(err: unknown, fallback = "Unexpected error"): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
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
): Promise<{ success: true; data: T } | { success: false; error: string }> {
  const raw = await parseBody(req);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid request payload",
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
