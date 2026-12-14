import type { UserMemory } from "@prisma/client";
import { ADDRESS_FORM_KEY, type MemorySource } from "@/lib/constants";
import { db } from "@/lib/db";

export const MEMORY_MIN_EVIDENCE = 3;
export const MEMORY_TTL_DAYS = 90;
export const DEFAULT_ADDRESS_FORM = "mình – bạn";

const DAY_MS = 24 * 60 * 60 * 1000;

type MemoryRuleFields = Pick<UserMemory, "source" | "evidenceCount" | "expiresAt">;

export function isMemoryInUse(m: MemoryRuleFields, now: Date = new Date()): boolean {
  if (m.expiresAt && m.expiresAt.getTime() <= now.getTime()) return false;
  if (m.source === "explicit") return true;
  // Short series have low statistical power, so non-explicit memories need repeated evidence.
  return m.evidenceCount >= MEMORY_MIN_EVIDENCE;
}

function expiryFor(source: string, now: Date): Date | null {
  return source === "explicit" ? null : new Date(now.getTime() + MEMORY_TTL_DAYS * DAY_MS);
}

export async function observeMemory(
  input: {
    key: string;
    category: string;
    value: string;
    source: MemorySource;
    confidence?: number;
  },
  now: Date = new Date(),
): Promise<UserMemory> {
  const key = input.key.trim();
  const fields = {
    category: input.category.trim(),
    value: input.value.trim(),
    source: input.source,
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    expiresAt: expiryFor(input.source, now),
  };
  const bump = { evidenceCount: { increment: 1 }, lastObservedAt: now };
  // Explicit wins: a non-explicit observation only adds evidence to an explicit row.
  // The `source` filter is checked inside the UPDATE, so an owner edit racing this write still wins.
  if (input.source !== "explicit") {
    const { count } = await db.userMemory.updateMany({
      where: { key, source: { not: "explicit" } },
      data: { ...bump, ...fields },
    });
    if (count > 0) return db.userMemory.findUniqueOrThrow({ where: { key } });
  }
  // One atomic upsert (INSERT … ON CONFLICT), so overlapping first saves count as two observations.
  return db.userMemory.upsert({
    where: { key },
    create: { key, ...fields, evidenceCount: 1, lastObservedAt: now },
    update: { ...bump, ...(input.source === "explicit" ? fields : {}) },
  });
}

export async function listPromptMemories(now: Date = new Date()): Promise<UserMemory[]> {
  // shortcut: in-memory filter over 100 rows, fine for one user; upgrade to a SQL `where` if the table grows past a few hundred rows.
  const rows = await db.userMemory.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return rows.filter((m) => isMemoryInUse(m, now)).slice(0, 25);
}

// Looked up by key so the address form never falls outside the prompt memory limit.
export async function loadPromptAddressForm(now: Date = new Date()): Promise<string> {
  const row = await db.userMemory.findUnique({ where: { key: ADDRESS_FORM_KEY } });
  return row && isMemoryInUse(row, now) ? row.value : DEFAULT_ADDRESS_FORM;
}

export function getAddressForm(memories: Pick<UserMemory, "key" | "value">[]): string {
  return memories.find((m) => m.key === ADDRESS_FORM_KEY)?.value ?? DEFAULT_ADDRESS_FORM;
}

export async function listMemories(): Promise<UserMemory[]> {
  return db.userMemory.findMany({ orderBy: { updatedAt: "desc" } });
}

export function toMemoryDTO(m: UserMemory, now: Date = new Date()) {
  return { ...m, inUse: isMemoryInUse(m, now) };
}

export async function updateMemoryByOwner(
  id: string,
  patch: { value?: string; category?: string },
  now: Date = new Date(),
): Promise<UserMemory | null> {
  const existing = await db.userMemory.findUnique({ where: { id } });
  if (!existing) return null;
  return db.userMemory.update({
    where: { id },
    data: {
      ...(patch.value !== undefined ? { value: patch.value.trim() } : {}),
      ...(patch.category !== undefined ? { category: patch.category.trim() } : {}),
      source: "explicit",
      expiresAt: null,
      lastObservedAt: now,
    },
  });
}

export async function deleteExpiredMemories(now: Date = new Date()): Promise<number> {
  // Explicit rows have expiresAt null, so `lt` never matches them.
  const { count } = await db.userMemory.deleteMany({ where: { expiresAt: { lt: now } } });
  return count;
}

export async function deleteMemory(id: string): Promise<boolean> {
  const { count } = await db.userMemory.deleteMany({ where: { id } });
  return count > 0;
}
