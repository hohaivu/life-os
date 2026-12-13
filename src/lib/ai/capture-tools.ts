import { tool } from "ai";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { formatDateKeyInTimezone } from "@/lib/ai/timezone";
import { parseVietnameseAmount } from "@/lib/currency";
import { db } from "@/lib/db";
import { recordCheckIn } from "@/lib/services/check-ins";
import { logHabitForDayKey, requireCanonicalDomainId } from "@/lib/services/life";
import { CANONICAL_DOMAIN_ENUM } from "@/lib/validators";
import { logFrictionlessOutputSchema, triageChaosOutputSchema } from "./output-schemas/core";

type TriageChaosOutput = z.infer<typeof triageChaosOutputSchema>;
type LogFrictionlessOutput = z.infer<typeof logFrictionlessOutputSchema>;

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

/** Finds an active habit by id, else by case-insensitive exact title, else by title substring. */
function resolveHabit(
  habits: { id: string; title: string }[],
  ref: { habitId?: string; title?: string },
) {
  if (ref.habitId) return habits.find((h) => h.id === ref.habitId);
  const wanted = ref.title!.toLowerCase();
  return (
    habits.find((h) => h.title.toLowerCase() === wanted) ??
    habits.find((h) => h.title.toLowerCase().includes(wanted))
  );
}

/**
 * Builds AI/MCP capture tools: `triageChaos` (save a caller-split brain dump in one transaction)
 * and `logFrictionless` (check-in, habits done, expenses and a note in one transaction).
 */
export function buildCaptureTools({ timezone }: { timezone: string }) {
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

    logFrictionless: tool({
      description:
        'Log in one call what the user explicitly reports doing or feeling today: an energy check-in (1-3, optional mood valence -2..2), habits done, expenses and a note. Only log what the user reports; to pass energy for a task suggestion, use `suggestNextTask` `energy` instead. Habits are matched by id or title among active habits and logged once per day (never un-logged); an unknown habit fails the whole call. Put expense amount words exactly as the user wrote them in `amount` (e.g. "50k"); unsure amounts come back in `needsConfirm` to ask the user. All parts are saved or none.',
      inputSchema: z
        .object({
          energy: z.number().int().min(1).max(3).optional().describe("1=low, 2=medium, 3=high"),
          valence: z
            .number()
            .int()
            .min(-2)
            .max(2)
            .optional()
            .describe("Mood -2..2; only with energy"),
          habits: z
            .array(
              z
                .object({
                  habitId: z.string().trim().min(1).optional(),
                  title: z.string().trim().min(1).optional(),
                  value: z.number().int().min(1).max(10000).optional(),
                })
                .refine((h) => Boolean(h.habitId || h.title), {
                  message: "Provide habitId or title.",
                }),
            )
            .max(10)
            .optional(),
          expenses: z
            .array(
              z.object({
                amount: z
                  .string()
                  .trim()
                  .min(1)
                  .max(40)
                  .describe("Amount words as the user wrote them, e.g. 50k, 1tr2"),
                category: z.string().trim().min(1).max(80).optional(),
                note: z.string().trim().max(500).optional(),
              }),
            )
            .max(10)
            .optional(),
          note: z.string().trim().min(1).max(2000).optional(),
        })
        .refine(
          (v) =>
            v.energy !== undefined || Boolean(v.habits?.length || v.expenses?.length || v.note),
          { message: "Provide at least one of energy, habits, expenses or note." },
        )
        .refine((v) => v.valence === undefined || v.energy !== undefined, {
          message: "valence needs energy.",
          path: ["valence"],
        }),
      outputSchema: logFrictionlessOutputSchema,
      execute: async (input): Promise<LogFrictionlessOutput> => {
        const now = new Date();
        const habitRefs = input.habits ?? [];
        const activeHabits = habitRefs.length
          ? await db.item.findMany({
              where: { type: "habit", status: "active" },
              select: { id: true, title: true },
            })
          : [];
        const habits = habitRefs.map((ref) => {
          const habit = resolveHabit(activeHabits, ref);
          if (!habit) {
            throw new Error(
              `No active habit matches "${ref.habitId ?? ref.title}"; nothing was logged.`,
            );
          }
          return { ...habit, value: ref.value };
        });
        const domainId = await requireCanonicalDomainId("life");
        const dateKey = formatDateKeyInTimezone(now, timezone);

        return db.$transaction(async (tx) => {
          const out: LogFrictionlessOutput = {
            checkIn: null,
            habits: [],
            transactions: [],
            needsConfirm: [],
            noteItemId: null,
          };
          if (input.energy !== undefined) {
            const row = await recordCheckIn({ energy: input.energy, valence: input.valence }, tx);
            out.checkIn = { id: row.id, energy: row.energy, valence: row.valence };
          }
          for (const habit of habits) {
            const { alreadyLogged } = await logHabitForDayKey(
              { itemId: habit.id, dateKey, value: habit.value },
              tx,
            );
            out.habits.push({ itemId: habit.id, title: habit.title, alreadyLogged });
          }
          for (const expense of input.expenses ?? []) {
            const saved = await saveExpenseOrConfirm(
              tx,
              {
                text: expense.note || expense.amount,
                amount: expense.amount,
                category: expense.category,
              },
              { domainId, now },
            );
            if ("transaction" in saved) out.transactions.push(saved.transaction);
            else out.needsConfirm.push(saved.needsConfirm);
          }
          if (input.note) {
            const created = await tx.item.create({
              data: {
                type: "note",
                status: "inbox",
                commitment: "idea",
                title: input.note.slice(0, 200),
                content: input.note.length > 200 ? input.note : null,
                domainId,
              },
            });
            out.noteItemId = created.id;
          }
          return out;
        });
      },
    }),
  };
}
