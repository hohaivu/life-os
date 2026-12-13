import { getEffectiveTimezone } from "@/lib/ai/timezone";
import { db } from "@/lib/db";
import {
  computeSafeToSpend,
  findSafeToSpendAnchor,
  type SafeToSpendResult,
} from "@/lib/finance-safe-to-spend";
import { listActiveCommitments } from "@/lib/services/finance";
import { loadStoredPrefs } from "@/lib/services/preferences";

export interface LoadSafeToSpendOptions {
  userId?: string;
  now?: Date;
  purchaseAmount?: number | null;
}

export async function loadSafeToSpend(
  opts: LoadSafeToSpendOptions = {},
): Promise<SafeToSpendResult> {
  const now = opts.now ?? new Date();
  const [prefs, accounts] = await Promise.all([
    loadStoredPrefs(opts.userId),
    db.financeAccount.findMany({
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const currency = typeof prefs.currency === "string" && prefs.currency ? prefs.currency : "VND";
  const timeZone = getEffectiveTimezone(prefs.timezone);
  const anchor = findSafeToSpendAnchor(accounts, currency);

  const [transactionsSinceAnchor, commitments] = await Promise.all([
    anchor
      ? db.financeTransaction.findMany({
          where: { occurredAt: { gt: anchor } },
          orderBy: { occurredAt: "asc" },
          select: {
            kind: true,
            amount: true,
            currency: true,
            occurredAt: true,
          },
        })
      : Promise.resolve([]),
    listActiveCommitments(currency),
  ]);

  return computeSafeToSpend({
    now,
    timeZone,
    currency,
    settings: {
      paydayDayOfMonth: prefs.paydayDayOfMonth ?? null,
      essentialsPerDay: prefs.essentialsPerDay ?? 0,
      minimumBuffer: prefs.minimumBuffer ?? 0,
    },
    accounts,
    transactionsSinceAnchor,
    subscriptions: commitments.subscriptions,
    installments: commitments.installments,
    purchaseAmount: opts.purchaseAmount,
  });
}
