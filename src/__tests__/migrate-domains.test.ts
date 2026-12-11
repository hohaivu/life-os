import { describe, expect, it, vi } from "vite-plus/test";
import { mapLegacyDomainKey, migrateDomainsToFour } from "../../scripts/migrate-domains-4";

describe("8 -> 4 domain migration", () => {
  it("maps every legacy 8-domain key and canonical 4-domain key accurately", () => {
    expect(mapLegacyDomainKey("mind_soul")).toBe("life");
    expect(mapLegacyDomainKey("health")).toBe("life");
    expect(mapLegacyDomainKey("network")).toBe("life");
    expect(mapLegacyDomainKey("creativity")).toBe("life");
    expect(mapLegacyDomainKey("admin")).toBe("life");
    expect(mapLegacyDomainKey("time_action")).toBe("work");
    expect(mapLegacyDomainKey("growth")).toBe("growth");
    expect(mapLegacyDomainKey("wealth")).toBe("finance");

    // Canonical keys & case/whitespace tolerance
    expect(mapLegacyDomainKey(" LIFE ")).toBe("life");
    expect(mapLegacyDomainKey("work")).toBe("work");
    expect(mapLegacyDomainKey("finance")).toBe("finance");
    expect(mapLegacyDomainKey("unrecognized")).toBe("life");
  });

  it("runs idempotently inside a transaction when run multiple times", async () => {
    const domainRows = [
      { id: "dom_mind", key: "mind_soul" },
      { id: "dom_health", key: "health" },
      { id: "dom_time", key: "time_action" },
      { id: "dom_growth", key: "growth" },
      { id: "dom_wealth", key: "wealth" },
    ];
    let seq = 1;

    const tx = {
      domain: {
        upsert: vi.fn(async ({ where }: { where: { key: string } }) => {
          const found = domainRows.find((d) => d.key === where.key);
          if (found) return found;
          const created = { id: `canon_${seq++}`, key: where.key };
          domainRows.push(created);
          return created;
        }),
        findMany: vi.fn(async () => [...domainRows]),
        deleteMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          const toDelete = new Set(where.id.in);
          for (let i = domainRows.length - 1; i >= 0; i--) {
            if (toDelete.has(domainRows[i].id)) domainRows.splice(i, 1);
          }
          return { count: toDelete.size };
        }),
      },
      item: { updateMany: vi.fn(async () => ({ count: 3 })) },
      project: { updateMany: vi.fn(async () => ({ count: 1 })) },
    };

    const prismaMock = {
      $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    // First run migrates 4 legacy domains (growth is already canonical)
    const first = await migrateDomainsToFour(prismaMock as never);
    expect(first.canonicalDomains).toBe(4);
    expect(first.migratedLegacyDomains).toBe(4);
    expect(first.deletedLegacyDomains).toBe(4);
    expect(domainRows.map((d) => d.key).sort()).toEqual(["finance", "growth", "life", "work"]);

    // Second run is a no-op (idempotent)
    const second = await migrateDomainsToFour(prismaMock as never);
    expect(second.canonicalDomains).toBe(4);
    expect(second.migratedLegacyDomains).toBe(0);
    expect(second.reassignedItems).toBe(0);
    expect(second.reassignedProjects).toBe(0);
    expect(second.deletedLegacyDomains).toBe(0);
  });
});
