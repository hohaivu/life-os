import { z } from "zod";

// Wire (JSON) shapes of the finance tool results. Dates are ISO strings.

/** `serializeSubscriptionItem` in src/lib/services/finance.ts */
const subscriptionOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  amount: z.number(),
  currency: z.string(),
  recurringRule: z.string(),
  monthlyEquivalent: z.number(),
  dueDate: z.string().nullable(),
});

/** `serializeInstallmentItem` in src/lib/services/finance.ts */
const installmentOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.string().nullable(),
  total: z.number(),
  months: z.number(),
  paidCount: z.number(),
  remainingCount: z.number(),
  monthlyAmount: z.number(),
  remainingAmount: z.number(),
  fee: z.number(),
  obligationTotal: z.number(),
  currency: z.string(),
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
});

/** `serializeSavingsGoalItem` in src/lib/services/finance.ts */
const savingsGoalOutputSchema = z.object({
  id: z.string(),
  title: z.string(),
  target: z.number(),
  current: z.number(),
  currency: z.string(),
});

/** `serializeAccount` over a FinanceAccount row */
const accountOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  balance: z.number(),
  currency: z.string(),
  balanceAsOf: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** `serializeTransaction` over a FinanceTransaction row with FINANCE_TX_ACCOUNT_INCLUDE */
const transactionOutputSchema = z.object({
  id: z.string(),
  kind: z.string(),
  amount: z.number(),
  currency: z.string(),
  category: z.string(),
  note: z.string().nullable(),
  occurredAt: z.string(),
  accountId: z.string().nullable(),
  account: z
    .object({ id: z.string(), name: z.string(), type: z.string(), currency: z.string() })
    .nullable(),
  projectId: z.string().nullable(),
  recurringRule: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** `serializeToolTransaction` in src/lib/ai/finance-transaction-tools.ts */
const toolTransactionOutputSchema = z.object({
  id: z.string(),
  kind: z.string(),
  amount: z.number(),
  currency: z.string(),
  category: z.string(),
  note: z.string().nullable(),
  recurringRule: z.string().nullable(),
  occurredAt: z.string(),
});

const goalWithPercentOutputSchema = savingsGoalOutputSchema.extend({ percent: z.number() });

export const manageSavingsGoalOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), goal: goalWithPercentOutputSchema }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    goalId: z.string(),
    title: z.string(),
  }),
  z.object({
    action: z.literal("contribute"),
    goal: goalWithPercentOutputSchema,
    transactionId: z.string().nullable(),
  }),
  z.object({ action: z.literal("update"), goal: goalWithPercentOutputSchema }),
]);

export const manageRecurringExpenseOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    count: z.number(),
    subscriptions: z.array(subscriptionOutputSchema),
  }),
  z.object({
    action: z.literal("create"),
    subscription: subscriptionOutputSchema,
    warning: z.string().optional(),
    duplicates: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          source: z.enum(["subscription", "legacyTransaction"]),
        }),
      )
      .optional(),
  }),
  z.object({
    action: z.literal("delete"),
    deleted: z.literal(true),
    id: z.string(),
    title: z.string(),
  }),
  z.object({ action: z.literal("update"), subscription: subscriptionOutputSchema }),
]);

export const manageInstallmentOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    count: z.number(),
    installments: z.array(installmentOutputSchema),
  }),
  z.object({ action: z.literal("create"), installment: installmentOutputSchema }),
  z.object({
    action: z.literal("pay"),
    installment: installmentOutputSchema,
    transactionId: z.string().nullable(),
  }),
  z.object({
    action: z.literal("archive"),
    archived: z.literal(true),
    installment: installmentOutputSchema,
  }),
  z.object({ action: z.literal("update"), installment: installmentOutputSchema }),
]);

export const logFinanceTransactionOutputSchema = z.union([
  z.object({
    logged: z.literal(true),
    transaction: toolTransactionOutputSchema,
    budgetSummary: z.object({
      month: z.string(),
      category: z.string(),
      envelopeType: z.string().nullable(),
      limitAmount: z.number().nullable(),
      carryoverAmount: z.number().nullable(),
      available: z.number().nullable(),
      spentThisMonth: z.number(),
      remaining: z.number().nullable(),
      currency: z.string(),
    }),
  }),
  z.object({
    logged: z.literal(false),
    needsConfirmation: z.literal(true),
    suggestedAmount: z.number().nullable(),
    amountText: z.string().optional(),
  }),
  z.object({ logged: z.literal(false), error: z.string() }),
]);

export const findFinanceTransactionsOutputSchema = z.object({
  count: z.number(),
  transactions: z.array(toolTransactionOutputSchema.omit({ recurringRule: true })),
});

const repayBase = {
  action: z.literal("repay"),
  anchor: z.string().nullable(),
  repaidAmount: z.number(),
  transaction: toolTransactionOutputSchema,
};

export const manageFinanceTransactionOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("delete"),
    deleted: z.literal(true),
    id: z.string(),
    kind: z.string(),
    amount: z.number(),
    category: z.string(),
    note: z.string().nullable(),
    occurredAt: z.string(),
  }),
  z.discriminatedUnion("mode", [
    z.object({
      ...repayBase,
      mode: z.literal("income"),
      originalTransaction: toolTransactionOutputSchema,
    }),
    z.object({ ...repayBase, mode: z.literal("lower_expense") }),
  ]),
  z.object({ action: z.literal("update"), transaction: toolTransactionOutputSchema }),
]);

const safeToSpendSettingsOutputSchema = z.object({
  paydayDayOfMonth: z.number().nullable(),
  essentialsPerDay: z.number(),
  minimumBuffer: z.number(),
});

/** `SafeToSpendResult` in src/types/life-os.ts plus the formatted message */
export const getSafeToSpendOutputSchema = z.object({
  status: z.enum(["ok", "short", "needs_setup"]),
  missing: z.array(z.enum(["payday", "accounts"])),
  currency: z.string(),
  today: z.string(),
  nextPayday: z.string().nullable(),
  daysUntilPayday: z.number().nullable(),
  available: z.object({
    accountsTotal: z.number(),
    sinceUpdateNet: z.number(),
    total: z.number(),
    anchor: z.string().nullable(),
  }),
  commitments: z.object({
    subscriptions: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        category: z.string(),
        amount: z.number(),
        recurringRule: z.string(),
        occurrences: z.number(),
        dueBeforePayday: z.number(),
        nextDueDate: z.string().nullable(),
      }),
    ),
    installments: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        provider: z.string().nullable(),
        monthlyAmount: z.number(),
        periodsDue: z.number(),
        dueBeforePayday: z.number(),
        obligationTotal: z.number(),
        fee: z.number(),
        remainingAmount: z.number(),
        months: z.number(),
      }),
    ),
    total: z.number(),
  }),
  essentials: z.object({ perDay: z.number(), total: z.number() }),
  minimumBuffer: z.number(),
  safeToSpend: z.number().nullable(),
  perDay: z.number().nullable(),
  purchaseAmount: z.number().nullable(),
  afterPurchase: z.number().nullable(),
  settings: safeToSpendSettingsOutputSchema,
  skipped: z.object({
    otherCurrencyAccounts: z.number(),
    otherCurrencyTransactions: z.number(),
    otherCurrencySubscriptions: z.number(),
    otherCurrencyInstallments: z.number(),
    undatedSubscriptions: z.number(),
  }),
  message: z.string(),
});

export const manageSafeToSpendSetupOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("listAccounts"),
    count: z.number(),
    accounts: z.array(accountOutputSchema),
  }),
  z.object({ action: z.literal("createAccount"), account: accountOutputSchema }),
  z.object({ action: z.literal("updateAccount"), account: accountOutputSchema }),
  z.object({
    action: z.literal("deleteAccount"),
    deleted: z.literal(true),
    account: accountOutputSchema,
  }),
  z.object({ action: z.literal("updateSettings"), settings: safeToSpendSettingsOutputSchema }),
]);

/** `getMonthlyFinanceSummary` result, returned by the MCP-native `getFinanceSummary` tool */
export const getFinanceSummaryOutputSchema = z.object({
  month: z.string(),
  currency: z.string(),
  totals: z.object({
    income: z.number(),
    expense: z.number(),
    saving: z.number(),
    net: z.number(),
    fixedMonthly: z.number(),
  }),
  budgets: z.array(
    z.object({
      id: z.string(),
      category: z.string(),
      envelopeType: z.string(),
      limitAmount: z.number(),
      carryoverAmount: z.number(),
      available: z.number(),
      spent: z.number(),
      remaining: z.number(),
      percent: z.number(),
    }),
  ),
  subscriptions: z.array(subscriptionOutputSchema),
  installments: z.array(installmentOutputSchema),
  transactions: z.array(transactionOutputSchema),
  savingsGoals: z.array(savingsGoalOutputSchema),
  accounts: z.array(accountOutputSchema),
});

/** `manageCoolingOffCart` in src/lib/ai/cooling-off-tools.ts */
export const manageCoolingOffCartOutputSchema = z.union([
  z.object({
    parked: z.literal(true),
    // The item spreads its FinanceMetadata, whose fields are all optional.
    item: z.object({
      id: z.string(),
      title: z.string(),
      kind: z.string().optional(),
      reason: z.string().optional(),
      amount: z.number().optional(),
      currency: z.string().optional(),
      coolingOffUntil: z.string().optional(),
    }),
    message: z.string(),
  }),
  z.object({ parked: z.literal(false), error: z.string() }),
  z.object({
    count: z.number(),
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        reason: z.string(),
        amount: z.number().nullable(),
        currency: z.string(),
        coolingOffUntil: z.string().nullable(),
        cooling: z.boolean(),
      }),
    ),
  }),
  z.object({ ok: z.literal(true), dropped: z.literal(true), itemId: z.string() }),
  z.object({
    ok: z.literal(true),
    bought: z.literal(true),
    itemId: z.string(),
    transaction: z.object({ id: z.string(), amount: z.number(), currency: z.string() }),
  }),
  z.object({
    ok: z.literal(false),
    bought: z.literal(false),
    needsConfirmation: z.literal(true),
    suggestedAmount: z.number().nullable(),
  }),
  z.object({ ok: z.literal(false), bought: z.literal(false).optional(), error: z.string() }),
]);
