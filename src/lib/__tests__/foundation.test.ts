import { describe, expect, it, vi } from "vite-plus/test";
import { CORE_ITEM_TYPES, DOMAINS, LEGACY_DOMAIN_REMAP } from "@/lib/constants";
import { formatCurrency } from "@/lib/currency";
import { mapLegacyDomainKey, migrateDomainsToFour } from "../../../scripts/migrate-domains-4";

describe("4-domain constants", () => {
  it("defines exactly 4 canonical domains in order", () => {
    expect(DOMAINS.map((d) => d.key)).toEqual(["life", "work", "growth", "finance"]);
    expect(DOMAINS.map((d) => d.order)).toEqual([0, 1, 2, 3]);
    for (const d of DOMAINS) {
      expect(d.name).toBeTruthy();
      expect(d.short).toBeTruthy();
      expect(d.icon).toBeTruthy();
      expect(d.color).toMatch(/^#/);
      expect(d.accent).toBeTruthy();
    }
  });

  it("exports core item types and legacy domain remap", () => {
    expect(CORE_ITEM_TYPES).toEqual(["goal", "task", "habit", "finance", "note"]);
    expect(LEGACY_DOMAIN_REMAP.time_action).toBe("work");
    expect(LEGACY_DOMAIN_REMAP.wealth).toBe("finance");
    expect(LEGACY_DOMAIN_REMAP.mind_soul).toBe("life");
  });
});

describe("formatCurrency", () => {
  it("formats VND with 0 fraction digits", () => {
    const out = formatCurrency(150000, "VND");
    expect(out).toContain("150");
    expect(out).toContain("₫");
    expect(out).not.toMatch(/[.,]00$/);
  });

  it("formats USD cleanly from number or string", () => {
    expect(formatCurrency("42.5", "USD")).toBe("$42.50");
  });

  it("falls back safely on NaN or invalid strings", () => {
    const fallback = formatCurrency("not-a-number", "VND");
    expect(fallback).toContain("0");
    expect(fallback).not.toContain("NaN");
  });
});

describe("migrate-domains-4", () => {
  it("maps legacy and canonical keys properly", () => {
    expect(mapLegacyDomainKey("mind_soul")).toBe("life");
    expect(mapLegacyDomainKey("health")).toBe("life");
    expect(mapLegacyDomainKey("network")).toBe("life");
    expect(mapLegacyDomainKey("creativity")).toBe("life");
    expect(mapLegacyDomainKey("admin")).toBe("life");
    expect(mapLegacyDomainKey("time_action")).toBe("work");
    expect(mapLegacyDomainKey("growth")).toBe("growth");
    expect(mapLegacyDomainKey("wealth")).toBe("finance");
    expect(mapLegacyDomainKey("work")).toBe("work");
    expect(mapLegacyDomainKey("unknown_key")).toBe("life");
  });

  it("migrates legacy domains idempotently inside a transaction", async () => {
    const domains = [
      { id: "d_mind", key: "mind_soul" },
      { id: "d_time", key: "time_action" },
      { id: "d_growth", key: "growth" },
      { id: "d_wealth", key: "wealth" },
    ];
    let nextId = 1;

    const itemUpdateMany = vi.fn(async () => ({ count: 2 }));
    const projectUpdateMany = vi.fn(async () => ({ count: 1 }));
    const domainDeleteMany = vi.fn(async () => ({ count: 3 }));

    const tx = {
      domain: {
        upsert: vi.fn(async ({ where }: { where: { key: string } }) => {
          const existing = domains.find((d) => d.key === where.key);
          if (existing) return existing;
          const created = { id: `canon_${nextId++}`, key: where.key };
          domains.push(created);
          return created;
        }),
        findMany: vi.fn(async () => [...domains]),
        deleteMany: domainDeleteMany,
      },
      item: { updateMany: itemUpdateMany },
      project: { updateMany: projectUpdateMany },
    };

    const prismaMock = {
      $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    const result = await migrateDomainsToFour(prismaMock as never);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(result.canonicalDomains).toBe(4);
    expect(result.migratedLegacyDomains).toBe(3);
    expect(result.reassignedItems).toBe(6);
    expect(result.reassignedProjects).toBe(3);
    expect(result.deletedLegacyDomains).toBe(3);
    expect(domainDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["d_mind", "d_time", "d_wealth"] } },
    });
  });
});
