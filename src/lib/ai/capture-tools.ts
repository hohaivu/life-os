import { tool } from "ai";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { parseVietnameseAmount } from "@/lib/currency";
import { db } from "@/lib/db";
import { requireCanonicalDomainId } from "@/lib/services/life";
import { CANONICAL_DOMAIN_ENUM } from "@/lib/validators";
import { triageChaosOutputSchema } from "./output-schemas/core";

type TriageChaosOutput = z.infer<typeof triageChaosOutputSchema>;

const DEFAULT_EXPENSE_CATEGORY = "Khác";

/**
 * Logs a `sure` Vietnamese amount as a VND expense; any other amount is saved as an inbox idea
 * and returned in `needsConfirm`, so an unsure amount is never logged as money.
 */
async function saveExpenseOrConfirm(
  tx: Prisma.TransactionClient,
  entry: { text: string; amount?: string; category?: string },
  { domainId, now }: { domainId: string; now: Date },
): Promise<
  | { transaction: TriageChaosOutput["transactions"][number] }
  | {
      item: TriageChaosOutput["items"][number];
      needsConfirm: TriageChaosOutput["needsConfirm"][number];
    }
> {
  const amountText = entry.amount ?? entry.text;
  const parsed = parseVietnameseAmount(amountText);
  if (parsed.confidence === "sure") {
    const category = entry.category ?? DEFAULT_EXPENSE_CATEGORY;
    const created = await tx.financeTransaction.create({
      data: {
        kind: "expense",
        amount: parsed.amount,
        currency: "VND",
        category,
        note: entry.text,
        occurredAt: now,
      },
    });
    return { transaction: { id: created.id, amount: parsed.amount, currency: "VND", category } };
  }
  const created = await tx.item.create({
    data: {
      type: "idea",
      status: "inbox",
      commitment: "idea",
      title: entry.text.slice(0, 200),
      content: `Số tiền cần xác nhận: ${amountText}`,
      domainId,
    },
  });
  return {
    item: { id: created.id, kind: "idea", title: created.title },
    needsConfirm: { itemId: created.id, text: entry.text, amountText, guess: parsed.amount },
  };
}

/** Builds AI/MCP capture tools: `triageChaos` (save a caller-split brain dump in one transaction). */
export function buildCaptureTools(_opts: { timezone: string }) {
  return {
    triageChaos: tool({
      description:
        'Save a raw brain dump in one call. Split the user\'s dump yourself, one entry per thing (expense, task, idea or journal). For an expense, put the amount words exactly as the user wrote them in `amount` (e.g. "45k", "1tr2"); the server parses them and logs only sure amounts as VND, and returns unsure ones in `needsConfirm` to ask the user. Tasks and ideas land in the inbox as ideas, so nothing is committed for the user. All entries are saved or none.',
      inputSchema: z.object({
        entries: z
          .array(
            z.object({
              kind: z.enum(["expense", "task", "idea", "journal"]),
              text: z.string().trim().min(1).max(500),
              amount: z
                .string()
                .trim()
                .min(1)
                .max(40)
                .optional()
                .describe("Expense amount words as the user wrote them, e.g. 45k, 1tr2"),
              category: z.string().trim().min(1).max(80).optional(),
              domainKey: CANONICAL_DOMAIN_ENUM.optional(),
            }),
          )
          .min(1)
          .max(30),
      }),
      outputSchema: triageChaosOutputSchema,
      execute: async ({ entries }): Promise<TriageChaosOutput> => {
        const now = new Date();
        const domainKeys = [...new Set(entries.map((e) => e.domainKey ?? "life"))];
        const domainIds = new Map(
          await Promise.all(
            domainKeys.map(async (key) => [key, await requireCanonicalDomainId(key)] as const),
          ),
        );

        return db.$transaction(async (tx) => {
          const out: TriageChaosOutput = { items: [], transactions: [], needsConfirm: [] };
          for (const entry of entries) {
            const domainId = domainIds.get(entry.domainKey ?? "life")!;
            if (entry.kind === "expense") {
              const saved = await saveExpenseOrConfirm(tx, entry, { domainId, now });
              if ("transaction" in saved) {
                out.transactions.push(saved.transaction);
              } else {
                out.items.push(saved.item);
                out.needsConfirm.push(saved.needsConfirm);
              }
              continue;
            }
            const created =
              entry.kind === "journal"
                ? await tx.item.create({
                    data: {
                      type: "journal",
                      status: "active",
                      title: entry.text.slice(0, 80),
                      content: entry.text,
                      scheduledAt: now,
                      domainId,
                    },
                  })
                : await tx.item.create({
                    data: {
                      type: entry.kind,
                      status: "inbox",
                      commitment: "idea",
                      title: entry.text.slice(0, 200),
                      // Keep the full text when the title is cut.
                      content: entry.text.length > 200 ? entry.text : null,
                      domainId,
                    },
                  });
            out.items.push({ id: created.id, kind: entry.kind, title: created.title });
          }
          return out;
        });
      },
    }),
  };
}
