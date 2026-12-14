import { tool } from "ai";
import { z } from "zod";
import {
  getSafeToSpendOutputSchema,
  manageSafeToSpendSetupOutputSchema,
} from "@/lib/ai/output-schemas/finance";
import { MAX_FINANCE_DECIMAL_AMOUNT } from "@/lib/finance-commitments";
import { formatSafeToSpendMessage } from "@/lib/finance-safe-to-spend";
import {
  createFinanceAccount,
  deleteFinanceAccount,
  listFinanceAccounts,
  updateFinanceAccount,
} from "@/lib/services/finance-accounts";
import { loadSafeToSpend } from "@/lib/services/finance-safe-to-spend";
import { updateStoredPrefs } from "@/lib/services/preferences";
import {
  createFinanceAccountSchema,
  FINANCE_ACCOUNT_TYPE_ENUM,
  FINANCE_CURRENCY_ENUM,
  updatePreferencesSchema,
} from "@/lib/validators";

export interface BuildSafeToSpendToolsOptions {
  defaultCurrency: "VND" | "USD";
}

export function buildSafeToSpendTools(opts: BuildSafeToSpendToolsOptions) {
  const { defaultCurrency } = opts;

  return {
    getSafeToSpend: tool({
      description:
        "Read-only Safe-to-Spend check until the next payday (available cash/bank minus card debt, since-update transactions, commitments due before payday, essentials, and minimum buffer), with an optional purchaseAmount preview and a ready Vietnamese message.",
      inputSchema: z.object({
        purchaseAmount: z
          .number()
          .positive()
          .max(MAX_FINANCE_DECIMAL_AMOUNT)
          .optional()
          .describe("Optional purchase price to preview remaining Safe-to-Spend after buying"),
      }),
      outputSchema: getSafeToSpendOutputSchema,
      execute: async (args): Promise<z.infer<typeof getSafeToSpendOutputSchema>> => {
        const result = await loadSafeToSpend({
          purchaseAmount: args.purchaseAmount,
        });
        return {
          ...result,
          message: formatSafeToSpendMessage(result),
        };
      },
    }),

    manageSafeToSpendSetup: tool({
      description:
        "List, create, update, or delete cash/bank/credit/debt/savings FinanceAccount balances, or update Safe-to-Spend settings (paydayDayOfMonth, essentialsPerDay, minimumBuffer). A BNPL balance is NOT an account: use manageInstallment for BNPL.",
      inputSchema: z.object({
        action: z.enum([
          "listAccounts",
          "createAccount",
          "updateAccount",
          "deleteAccount",
          "updateSettings",
        ]),
        accountId: z.string().min(1).optional().describe("Existing FinanceAccount ID"),
        name: createFinanceAccountSchema.shape.name
          .optional()
          .describe("Account name (required for createAccount)"),
        type: FINANCE_ACCOUNT_TYPE_ENUM.optional().describe(
          "Account type: cash, bank, credit, savings, or debt (required for createAccount)",
        ),
        balance: z
          .number()
          .finite()
          .min(-MAX_FINANCE_DECIMAL_AMOUNT)
          .max(MAX_FINANCE_DECIMAL_AMOUNT)
          .optional()
          .describe("Current account balance; updating it advances balanceAsOf to now"),
        currency: FINANCE_CURRENCY_ENUM.optional(),
        paydayDayOfMonth: updatePreferencesSchema.shape.paydayDayOfMonth.describe(
          "Monthly payday day of month (1-31, or null to clear)",
        ),
        essentialsPerDay: updatePreferencesSchema.shape.essentialsPerDay.describe(
          "Estimated daily essential spending until payday",
        ),
        minimumBuffer: updatePreferencesSchema.shape.minimumBuffer.describe(
          "Minimum safety buffer to hold back until payday",
        ),
      }),
      outputSchema: manageSafeToSpendSetupOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageSafeToSpendSetupOutputSchema>> => {
        switch (args.action) {
          case "listAccounts": {
            const accounts = await listFinanceAccounts();
            return {
              action: "listAccounts" as const,
              count: accounts.length,
              accounts,
            };
          }

          case "createAccount": {
            const account = await createFinanceAccount({
              name: args.name,
              type: args.type,
              ...(args.balance !== undefined ? { balance: args.balance } : {}),
              currency: args.currency ?? defaultCurrency,
            });
            return {
              action: "createAccount" as const,
              account,
            };
          }

          case "updateAccount": {
            if (!args.accountId) {
              throw new Error("Updating an account requires 'accountId'.");
            }
            const patch: Record<string, unknown> = {};
            if (args.name !== undefined) patch.name = args.name;
            if (args.type !== undefined) patch.type = args.type;
            if (args.balance !== undefined) patch.balance = args.balance;
            if (args.currency !== undefined) patch.currency = args.currency;
            const account = await updateFinanceAccount(args.accountId, patch);
            return {
              action: "updateAccount" as const,
              account,
            };
          }

          case "deleteAccount": {
            if (!args.accountId) {
              throw new Error("Deleting an account requires 'accountId'.");
            }
            const account = await deleteFinanceAccount(args.accountId);
            return {
              action: "deleteAccount" as const,
              deleted: true,
              account,
            };
          }

          case "updateSettings": {
            const rawPatch: Record<string, unknown> = {};
            if (args.paydayDayOfMonth !== undefined) {
              rawPatch.paydayDayOfMonth = args.paydayDayOfMonth;
            }
            if (args.essentialsPerDay !== undefined) {
              rawPatch.essentialsPerDay = args.essentialsPerDay;
            }
            if (args.minimumBuffer !== undefined) {
              rawPatch.minimumBuffer = args.minimumBuffer;
            }
            if (Object.keys(rawPatch).length === 0) {
              throw new Error(
                "Updating settings requires at least one of 'paydayDayOfMonth', 'essentialsPerDay', or 'minimumBuffer'.",
              );
            }

            const parsed = updatePreferencesSchema.safeParse(rawPatch);
            if (!parsed.success) {
              throw new Error(parsed.error.issues[0]?.message || "Invalid settings payload.");
            }

            const nextPrefs = await updateStoredPrefs(undefined, (current) => ({
              ...current,
              ...parsed.data,
              notifications: current.notifications,
            }));

            return {
              action: "updateSettings" as const,
              settings: {
                paydayDayOfMonth: nextPrefs.paydayDayOfMonth,
                essentialsPerDay: nextPrefs.essentialsPerDay,
                minimumBuffer: nextPrefs.minimumBuffer,
              },
            };
          }
        }
      },
    }),
  };
}
