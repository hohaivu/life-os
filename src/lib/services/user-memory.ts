import type { UserMemory } from "@prisma/client";
import { MEMORY_SOURCES, type MemorySource } from "@/lib/constants";
import { db } from "@/lib/db";
import type { MemoryDto } from "@/types/life-os";

export { MEMORY_SOURCES, type MemorySource };

export const MEMORY_MIN_EVIDENCE = 3;
export const MEMORY_TTL_DAYS = 90;
export const ADDRESS_FORM_KEY = "address_form";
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
  const category = input.category.trim();
  const value = input.value.trim();
  const existing = await db.userMemory.findUnique({ where: { key } });

  if (!existing) {
    return db.userMemory.create({
      data: {
        key,
        category,
        value,
        source: input.source,
        ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
        evidenceCount: 1,
        lastObservedAt: now,
        expiresAt: expiryFor(input.source, now),
      },
    });
  }

  if (existing.source === "explicit" && input.source !== "explicit") {
    return db.userMemory.update({
      where: { id: existing.id },
      data: { evidenceCount: { increment: 1 }, lastObservedAt: now },
    });
  }

  return db.userMemory.update({
    where: { id: existing.id },
    data: {
      category,
      value,
      source: input.source,
      ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
      evidenceCount: { increment: 1 },
      lastObservedAt: now,
      expiresAt: expiryFor(input.source, now),
    },
  });
}

export async function listPromptMemories(now: Date = new Date()): Promise<UserMemory[]> {
  // shortcut: in-memory filter over 100 rows, fine for one user; upgrade to a SQL `where` if the table grows past a few hundred rows.
  const rows = await db.userMemory.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return rows.filter((m) => isMemoryInUse(m, now)).slice(0, 25);
}

export function getAddressForm(memories: Pick<UserMemory, "key" | "value">[]): string {
  return memories.find((m) => m.key === ADDRESS_FORM_KEY)?.value ?? DEFAULT_ADDRESS_FORM;
}

export function toMemoryDto(m: UserMemory, now: Date = new Date()): MemoryDto {
  return {
    id: m.id,
    key: m.key,
    category: m.category,
    value: m.value,
    source: m.source as MemorySource,
    evidenceCount: m.evidenceCount,
    lastObservedAt: m.lastObservedAt.toISOString(),
    expiresAt: m.expiresAt?.toISOString() ?? null,
    updatedAt: m.updatedAt.toISOString(),
    inUse: isMemoryInUse(m, now),
  };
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

export async function deleteMemory(id: string): Promise<boolean> {
  const { count } = await db.userMemory.deleteMany({ where: { id } });
  return count > 0;
}
