import { PrismaClient } from "@prisma/client";
import { DOMAINS, LEGACY_DOMAIN_REMAP, type DomainKey } from "../src/lib/constants";

const CANONICAL_KEYS = new Set<DomainKey>(DOMAINS.map((d) => d.key));

/**
 * Map a legacy (8-domain) or canonical (4-domain) key to its canonical 4-domain key.
 * Unknown keys safely default to "life".
 */
export function mapLegacyDomainKey(key: string): DomainKey {
  const normalized = key.trim().toLowerCase();
  if (CANONICAL_KEYS.has(normalized as DomainKey)) {
    return normalized as DomainKey;
  }
  return LEGACY_DOMAIN_REMAP[normalized] ?? "life";
}

export interface MigrateDomainsResult {
  canonicalDomains: number;
  migratedLegacyDomains: number;
  reassignedItems: number;
  reassignedProjects: number;
  deletedLegacyDomains: number;
}

type DomainTx = Pick<PrismaClient, "domain" | "item" | "project">;

async function executeMigration(tx: DomainTx): Promise<MigrateDomainsResult> {
  const canonicalIds = {} as Record<DomainKey, string>;

  for (const dom of DOMAINS) {
    const record = await tx.domain.upsert({
      where: { key: dom.key },
      update: {
        name: dom.name,
        description: dom.description,
        icon: dom.icon,
        color: dom.color,
        accent: dom.accent,
        order: dom.order,
      },
      create: {
        key: dom.key,
        name: dom.name,
        description: dom.description,
        icon: dom.icon,
        color: dom.color,
        accent: dom.accent,
        order: dom.order,
      },
    });
    canonicalIds[dom.key] = record.id;
  }

  const allDomains = await tx.domain.findMany({
    select: { id: true, key: true },
  });

  const legacyDomains = allDomains.filter((d) => !CANONICAL_KEYS.has(d.key as DomainKey));

  let reassignedItems = 0;
  let reassignedProjects = 0;

  for (const legacy of legacyDomains) {
    const targetKey = mapLegacyDomainKey(legacy.key);
    const targetId = canonicalIds[targetKey];

    const itemRes = await tx.item.updateMany({
      where: { domainId: legacy.id },
      data: { domainId: targetId },
    });
    reassignedItems += itemRes.count;

    const projectRes = await tx.project.updateMany({
      where: { domainId: legacy.id },
      data: { domainId: targetId },
    });
    reassignedProjects += projectRes.count;
  }

  let deletedLegacyDomains = 0;
  if (legacyDomains.length > 0) {
    const delRes = await tx.domain.deleteMany({
      where: { id: { in: legacyDomains.map((d) => d.id) } },
    });
    deletedLegacyDomains = delRes.count;
  }

  return {
    canonicalDomains: DOMAINS.length,
    migratedLegacyDomains: legacyDomains.length,
    reassignedItems,
    reassignedProjects,
    deletedLegacyDomains,
  };
}

/**
 * Idempotently migrate legacy 8-domain records to the canonical 4 domains inside a transaction.
 */
export async function migrateDomainsToFour(prisma: PrismaClient): Promise<MigrateDomainsResult> {
  if (typeof (prisma as Partial<PrismaClient>).$transaction === "function") {
    return prisma.$transaction((tx) => executeMigration(tx));
  }
  return executeMigration(prisma);
}

if ((import.meta as { main?: boolean }).main) {
  const prisma = new PrismaClient();
  migrateDomainsToFour(prisma)
    .then((result) => {
      console.log("4-domain migration complete:", result);
    })
    .catch((err) => {
      console.error("4-domain migration failed:", err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
