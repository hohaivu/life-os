import crypto from "node:crypto";
import { db } from "@/lib/db";
import type { ApiTokenScope } from "@/lib/validators";

export { API_TOKEN_SCOPES, type ApiTokenScope } from "@/lib/validators";

export interface ApiTokenSummary {
  id: string;
  name: string;
  scope: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const API_TOKEN_SUMMARY_SELECT = {
  id: true,
  name: true,
  scope: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

function toApiTokenSummary(row: ApiTokenSummary): ApiTokenSummary {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    lastUsedAt: row.lastUsedAt ?? null,
    revokedAt: row.revokedAt ?? null,
    createdAt: row.createdAt,
  };
}

export function generateApiToken(): { rawToken: string; tokenHash: string } {
  const rawToken = "los_" + crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  return { rawToken, tokenHash };
}

export async function listApiTokens(): Promise<ApiTokenSummary[]> {
  const tokens = await db.apiToken.findMany({
    orderBy: { createdAt: "desc" },
    select: API_TOKEN_SUMMARY_SELECT,
  });
  return tokens.map(toApiTokenSummary);
}

export async function createApiToken(
  name: string,
  scope: ApiTokenScope = "full",
): Promise<{ token: ApiTokenSummary; rawToken: string }> {
  const { rawToken, tokenHash } = generateApiToken();
  const created = await db.apiToken.create({
    data: { name, tokenHash, scope },
    select: API_TOKEN_SUMMARY_SELECT,
  });
  return {
    token: toApiTokenSummary(created),
    rawToken,
  };
}

export async function revokeApiToken(id: string): Promise<ApiTokenSummary | null> {
  const existing = await db.apiToken.findUnique({
    where: { id },
    select: API_TOKEN_SUMMARY_SELECT,
  });
  if (!existing) return null;
  if (existing.revokedAt !== null) {
    return toApiTokenSummary(existing);
  }

  const updated = await db.apiToken.update({
    where: { id },
    data: { revokedAt: new Date() },
    select: API_TOKEN_SUMMARY_SELECT,
  });
  return toApiTokenSummary(updated);
}
