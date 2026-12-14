# Finance

The finance domain tracks money transactions, monthly budgets, savings goals, subscriptions, and installments (Trả góp), including BNPL purchases. It also computes Safe-to-Spend, the amount the user can spend before the next payday. Read this page to find the entry points, the monthly summary rules, Safe-to-Spend, and the contracts for commitments.

## Terms

- **Item**: a row in the `Item` table. Finance rows have `type` set to `finance`.
- **Transaction**: a `FinanceTransaction` row. Its `kind` is `income`, `expense`, `transfer`, or `saving`.
- **Recurring transaction**: an expense Transaction with a `recurringRule` of `daily`, `weekly`, `monthly`, or `yearly`.
- **Legacy recurring transaction**: a recurring transaction that exists when the backfill migration runs. The migration reads these rows. Eligibility depends on that presence, not on the creation date. PR #12 is historical context only.
- **Subscription**: a finance Item that repeats a payment. Its `metadata.kind` is `subscription`.
- **Installment** (Trả góp): a finance Item that splits one total into equal monthly payments.
- **Commitment**: a subscription or an installment.
- **Savings goal**: a finance Item with `metadata.kind` set to `goal`.
- **Cooling-off item**: a finance Item with `metadata.kind` set to `cooling_off`. It is a parked purchase, not spending.
- **Amount text**: an amount as the owner typed it, such as `45k` or `1tr2`.
- **Transaction source**: the `FinanceTransaction.source` value that records where a row came from.
- **Monthly equivalent**: a subscription amount converted to one month.
- **Fixed monthly total**: `totals.fixedMonthly`. It sums the monthly equivalents of the subscriptions and the monthly amounts of the active installments.
- **State field**: a field that can change installment state. It is `metadata`, `startDate`, `dueDate`, `status`, or a `type` that differs from the stored type.
- **Snapshot**: the stored values of an Item that a request reads before it writes.
- **Partial PATCH**: a `PATCH` that sends only some fields of an Item or of its metadata.
- **Safe-to-Spend**: the amount the user can spend before the next payday. The server computes it.
- **Anchor**: the latest `balanceAsOf` of the included accounts. Transactions after the anchor change Safe-to-Spend.
- **Account**: a `FinanceAccount` row. Its `type` is `cash`, `bank`, `credit`, `debt`, or `savings`.
- **BNPL**: a buy-now-pay-later purchase (Mua trước trả sau). It is an installment with a `provider`.
- **Fee**: the part of a BNPL total above the sum of the monthly amounts.
- **Bill split**: a shared bill. The user pays a share, or fronts the whole bill (ứng cả bàn).
- **Budget**: a `FinanceBudget` row. It holds one monthly limit for one category.
- **Category budget**: a budget with `envelopeType` `category`. It never carries a balance.
- **Fund**: a budget with `envelopeType` `flexible` or `seasonal`. It carries its balance into the next month.
- **Limit**: the `limitAmount` of a budget. It is the monthly amount the owner sets.
- **Carryover**: the `carryoverAmount` of a fund. It is the balance copied from the previous month. It may be negative.
- **Spent**: the sum of the month's expenses in the budget category.
- **Available**: the limit plus the carryover of a fund. For a category budget, available equals the limit.
- **Remaining**: available minus spent. It may be negative.
- **Rollover**: the monthly copy of each fund into the current month. See Funds.

## Entry points

| Entry point                                                                                            | Code                                                                                                                                           | Purpose                                                                                                                              |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/finance/summary?month=YYYY-MM`                                                               | `src/routes/api/finance/summary.ts`                                                                                                            | Returns the monthly summary.                                                                                                         |
| `GET`, `POST /api/finance/transactions`                                                                | `src/routes/api/finance/transactions/index.ts`                                                                                                 | Lists or creates transactions.                                                                                                       |
| `PATCH`, `DELETE /api/finance/transactions/:id`                                                        | `src/routes/api/finance/transactions/$id.ts`                                                                                                   | Updates or deletes one transaction.                                                                                                  |
| `POST /api/finance/installments/:id/pay`                                                               | `src/routes/api/finance/installments/$id/pay.ts`                                                                                               | Marks one installment period paid.                                                                                                   |
| `computeMonthlySummary`, `getMonthlyFinanceSummary`                                                    | `src/lib/services/finance.ts`                                                                                                                  | Build the monthly summary.                                                                                                           |
| `getMonthRange`, `getMonthBoundsInTimezone`                                                            | `src/lib/services/finance.ts`, `src/lib/ai/timezone.ts`                                                                                        | Build the month range in the user's timezone.                                                                                        |
| `payInstallmentItem`                                                                                   | `src/lib/services/finance-installments.ts`                                                                                                     | Pays one installment period in one database transaction.                                                                             |
| `normalizeInstallmentItemWrite`                                                                        | `src/lib/services/finance-installments.ts`                                                                                                     | Validates installment metadata on generic Item writes.                                                                               |
| Commitment rules                                                                                       | `src/lib/finance-commitments.ts`                                                                                                               | Pure rules for subscriptions and installments. The UI imports this module.                                                           |
| `buildFinanceTools`                                                                                    | `src/lib/ai/finance-tools.ts`                                                                                                                  | AI and MCP tools for savings goals, subscriptions, and installments.                                                                 |
| `logFinanceTransaction`                                                                                | `src/lib/ai/finance-transaction-tools.ts`                                                                                                      | AI and MCP tool that logs one transaction.                                                                                           |
| `manageFinanceTransaction`                                                                             | `src/lib/ai/finance-transaction-tools.ts`                                                                                                      | AI and MCP tool that updates, deletes, or records a bill-split repayment for one transaction by id.                                  |
| `buildFinanceTransactionTools`                                                                         | `src/lib/ai/finance-transaction-tools.ts`                                                                                                      | Registers `logFinanceTransaction` and `manageFinanceTransaction`.                                                                    |
| `runScheduler`                                                                                         | `src/lib/services/scheduler.ts`                                                                                                                | Advances the due date of recurring finance Items and runs the fund rollover.                                                         |
| `GET`, `POST`, `DELETE /api/finance/budgets`                                                           | `src/routes/api/finance/budgets.ts`                                                                                                            | Lists, upserts, or deletes monthly budgets and funds.                                                                                |
| `rollOverFinanceFunds`                                                                                 | `src/lib/services/finance-funds.ts`                                                                                                            | Copies each fund of the previous month into the current month, once.                                                                 |
| `budgetBalance`, `sumExpenseByCategory`                                                                | `src/lib/finance-commitments.ts`                                                                                                               | Shared rules for available and remaining amounts and spent amounts.                                                                  |
| `GET`, `POST /api/finance/accounts`                                                                    | `src/routes/api/finance/accounts/index.ts`                                                                                                     | Lists or creates finance accounts.                                                                                                   |
| `PATCH`, `DELETE /api/finance/accounts/:id`                                                            | `src/routes/api/finance/accounts/$id.ts`                                                                                                       | Updates or deletes one finance account.                                                                                              |
| `GET /api/finance/safe-to-spend?purchase=`                                                             | `src/routes/api/finance/safe-to-spend.ts`                                                                                                      | Returns the Safe-to-Spend result. `purchase` is an optional positive amount.                                                         |
| `PATCH /api/preferences`                                                                               | `src/routes/api/preferences.ts`                                                                                                                | Updates preferences, including the Safe-to-Spend keys.                                                                               |
| `computeSafeToSpend`, `formatSafeToSpendMessage`, `findSafeToSpendAnchor`, `resolveBillSplitRepayment` | `src/lib/finance-safe-to-spend.ts`                                                                                                             | Pure Safe-to-Spend engine, anchor helper, bill-split repayment rule, and sentence builder. No database access.                       |
| `loadSafeToSpend`                                                                                      | `src/lib/services/finance-safe-to-spend.ts`                                                                                                    | Loads the rows and calls the engine.                                                                                                 |
| `loadStoredPrefs`, `updateStoredPrefs`                                                                 | `src/lib/services/preferences.ts`                                                                                                              | Read and write the `prefs-<userId>` setting.                                                                                         |
| Account service                                                                                        | `src/lib/services/finance-accounts.ts`                                                                                                         | `listFinanceAccounts`, `createFinanceAccount`, `updateFinanceAccount`, `deleteFinanceAccount`. Shared by the routes and the AI tool. |
| `stepRecurrenceDate`, `normalizeRecurrenceRule`                                                        | `src/lib/recurrence.ts`                                                                                                                        | Shared recurrence rules, used by the scheduler and Safe-to-Spend.                                                                    |
| `getLocalDateStartInstant`                                                                             | `src/lib/ai/timezone.ts`                                                                                                                       | First instant of a civil date in a timezone.                                                                                         |
| `FinanceServiceError`                                                                                  | `src/lib/services/finance.ts`                                                                                                                  | Error class for finance service failures.                                                                                            |
| `buildSafeToSpendTools`                                                                                | `src/lib/ai/safe-to-spend-tools.ts`                                                                                                            | Registers `getSafeToSpend` and `manageSafeToSpendSetup`.                                                                             |
| `findFinanceTransactions`                                                                              | `src/lib/ai/finance-transaction-tools.ts`                                                                                                      | Read-only search of finance transactions.                                                                                            |
| Safe-to-Spend UI                                                                                       | `src/components/life-os/finance-safe-to-spend-card.tsx`, `finance-safe-to-spend-setup.tsx`, `finance-installment-row.tsx`                      | The card, the setup editor, and the installment rows with BNPL totals.                                                               |
| Finance UI                                                                                             | `src/components/life-os/finance-overview.tsx`, `finance-recurring-card.tsx`, `finance-installments-card.tsx`, `finance-savings-goals-card.tsx` | Shows the month, subscriptions, installments, and savings goals.                                                                     |

## Amount parsing

`parseVietnameseAmount` (`src/lib/currency.ts`) turns one Vietnamese amount expression into one result. The function is pure and deterministic.

- The result is `{confidence: "sure", amount}` or `{confidence: "confirm", amount: number | null}`.
- Units: `k`, `ng`, `nghìn`, and `ngàn` mean 1,000. `tr`, `triệu`, and `củ` mean 1,000,000. `tỷ` and `tỉ` mean 1,000,000,000. Accents are optional.
- The letter `m` is not a unit. It is ambiguous.
- Digits after a unit are a fraction of it. `1tr2` is 1,200,000, and `2k5` is 2,500. A tail longer than three digits returns `confirm` with null.
- A decimal before a unit has one or two fraction digits. `1,5tr` is 1,500,000. `1,500tr` returns `confirm` with null.
- Without a unit, `.`, `,`, or a space separates groups of three digits. `150.000` is 150,000.
- A trailing `đ`, `₫`, `vnd`, or `đồng` marker is allowed.
- A bare number below 1,000 with no marker returns `confirm` with that number. `45` returns `confirm` with 45.
- Any other text, an unknown unit, zero, a negative value, or a value above `MAX_FINANCE_DECIMAL_AMOUNT` returns `confirm` with null.
- Every `sure` amount is a whole number from 1 to `MAX_FINANCE_DECIMAL_AMOUNT`.
- Reason: a quick capture such as "cf 45k" needs a parser that never guesses. Ambiguous input makes the caller ask.
- Reason: a bare number below 1,000 usually means thousands. The owner confirms it.
- The web Quick Log and the inline edit call `parseTxAmountInput`. It uses the parse only for VND when the result is `sure`. Otherwise it uses the plain number parse, so `45` stays 45.

## Monthly summary

`getMonthlyFinanceSummary` reads the rows. `computeMonthlySummary` builds the summary from them. The summary currency is the user currency setting, and it defaults to `VND`.

### Month

- The month uses the form `YYYY-MM`. A missing or invalid month resolves to the current month in the user's timezone.
- The user's timezone is the `timezone` value of the `prefs-<userId>` setting. When no user id is given, or the id is `api-token`, the earliest user's setting is used.
- When that value is empty, the `USER_TIMEZONE` variable is used. When the chosen value is not a valid timezone name, the timezone is `Asia/Ho_Chi_Minh`.
- The month range is `[start, end)`. `start` is the first instant of day 1 in the user's timezone. `end` is the first instant of day 1 of the next month, and `end` is excluded.
- When DST skips local midnight on day 1, the bound uses the transition instant. When DST repeats local midnight on day 1, the bound uses the first occurrence.
- The year range is 0000 to 9999, as the `YYYY-MM` form allows. The end of `9999-12` is the first instant of year 10000.
- A transaction counts in the month when `occurredAt >= start` and `occurredAt < end`.
- `getMonthBoundsInTimezone` (`src/lib/ai/timezone.ts`) computes the range. `getMonthRange` (`src/lib/services/finance.ts`) resolves the month key and calls it.
- Reason: with UTC bounds, a transaction at 00:00 to 06:59 on day 1 in Vietnam fell into the previous month.

### Totals

| Value                         | Rule                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `income`, `expense`, `saving` | Sums of the month's transactions of each kind. `transfer` rows are not summed. |
| `net`                         | `income` minus `expense`. `saving` does not change `net`.                      |
| Each total                    | Rounded to two decimals.                                                       |
| `fixedMonthly`                | See the fixed monthly total below.                                             |

### Budgets

A budget applies to one category in one month. `spent` sums the month's expenses in that category. Category names compare by literal equality after trimming and lowercasing both sides. This rule applies in the summary, in `getTodayContext` (`src/lib/ai/tools.ts`), and in `logFinanceTransaction` (`src/lib/ai/finance-transaction-tools.ts`). Stored categories keep their original text, and budget upsert keys stay exact.

Budgets whose categories differ only by case or spacing each show the same `spent`. `logFinanceTransaction` picks the budget whose category equals the logged category exactly. Otherwise it picks the first match in category order.

- `available` equals `limitAmount` plus `carryoverAmount` for a fund. For a category budget, `available` equals `limitAmount`.
- Reason: a category budget never carries a balance, so its amounts match the original category rule.
- `remaining` equals `available` minus `spent`. It may be negative.
- `percent` rounds `spent` divided by `available` times 100. It is 0 when `available` is zero or less.
- The summary, `getTodayContext`, `logFinanceTransaction`, and the fund rollover compute these values with `budgetBalance`. Each one reads `spent` from `sumExpenseByCategory`.
- Reason: one helper keeps the four paths equal.

### Transaction totals source

- Transaction totals (`income`, `expense`, `saving`, and `net`) read `FinanceTransaction` rows only. Finance Items do not change transaction totals.
- Commitments remain separate from transaction totals. `totals.fixedMonthly` reads active subscription and installment finance Items. Reason: subscriptions and installments persist across months, and each needs a due date and a payment state (see the commitments decision).
- `/api/stats` `week.income` and `week.expense` sum the `income` and `expense` transactions whose `occurredAt` falls in the stats week (`src/routes/api/stats.ts`). The week runs Sunday to Saturday on the server clock.
- `/api/insights` `finance` comes from the current month's summary (`src/routes/api/insights.ts`). `income`, `expenses`, and `net` map the summary transaction totals. `subscriptions` maps `totals.fixedMonthly`, and `savingsGoals` maps the summary goals (`title`, `target`, `current`).
- `/api/projects/:id` `stats.income`, `stats.expense`, and `stats.net` sum the `income` and `expense` transactions with that `projectId`, in every month (`src/routes/api/projects/$id.ts`).
- `getTodayContext` (`src/lib/ai/tools.ts`) sums up to 200 of the month's transactions, newest first, with the same month range.
- The morning cron job (`src/routes/api/cron/$job.ts`) sums the month's expense rows with the same month range.
- Legacy `Item(type="finance")` rows with `metadata.kind` set to `income` or `expense` never count toward transaction totals. An active legacy Item that matches the subscription rule still counts toward `totals.fixedMonthly`, whatever its `metadata.kind` value. The subscription rule needs `metadata.subscription` set to `true`, and `metadata.recurring` set to a non-empty value other than `one-time` (see Subscriptions). Legacy finance Items stay visible as items, and no migration or deletion changes them.

### Savings goals

- A savings goal is a finance Item with `metadata.kind` set to `goal` and a status other than `archived`.
- The summary lists every savings goal. The list does not depend on the month.
- A savings goal that also has the legacy subscription flags (`subscription` set to `true` and a `recurring` value) stays in the list.
- `target` comes from `metadata.target`. It falls back to `metadata.amount` when `target` is missing.
- `currency` is `metadata.currency` as stored when it is a non-empty string. Otherwise it is the summary currency. The value is not trimmed.
- Reason: the savings-goal move promised no change in behaviour.

### Subscriptions and installments

- The summary lists every active subscription and every active installment. The lists do not depend on the month.
- Archived Items do not appear in the summary.
- Done installments do not appear in the summary.
- Reason: a recurring transaction appeared only in the month it was logged. The summary reads subscription and installment Items instead, so each one shows in every month.

### Transactions

- `transactions` lists the transactions of the month, newest first.
- A transaction counts in the month, in the user's timezone, that contains its `occurredAt` value.
- Recurring transactions logged after the migration runs appear only here. They do not create subscriptions.
- The migration `20261212000000_backfill_legacy_recurring_subscriptions` keeps each recurring transaction row as a dated expense.
- The migration also creates subscriptions for some recurring transaction titles. See Subscriptions.

## Transaction routes

| Route                                  | Behaviour                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /api/finance/transactions`        | Returns up to 500 transactions. A `month` value limits the result to that month in the user's timezone. |
| `POST /api/finance/transactions`       | Validates the body. An unknown `accountId` returns 400.                                                 |
| `PATCH /api/finance/transactions/:id`  | Returns 404 when the transaction is missing.                                                            |
| `DELETE /api/finance/transactions/:id` | Returns `{ ok: true }`, even when the id is missing.                                                    |

## Transaction source

`FinanceTransaction.source` records where a row came from. It is set on create only.

| Value    | Written by                                                                            |
| -------- | ------------------------------------------------------------------------------------- |
| `manual` | `POST /api/finance/transactions` from the web form, and the web cooling-off card buy. |
| `chat`   | `logFinanceTransaction` and `manageCoolingOffCart` from the web chat agent.           |
| `slack`  | The same two tools, when the caller is a Slack turn.                                  |
| `mcp`    | The same two tools, when the caller is an MCP client.                                 |
| null     | Legacy rows, and other writers: savings contributions and installment payments.       |

- `transactionSourceFor` (`src/lib/ai/finance-transaction-tools.ts`) maps a tool caller to `slack` or `mcp`. Every other caller maps to `chat`.
- `PATCH /api/finance/transactions/:id` cannot set or change `source`.
- Reason: the source records where a row came from, so an edit must not change it.
- The backup schema accepts `source` as nullable and optional. Backups made before this field still restore.

## Account routes

| Route                              | Behaviour                                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/finance/accounts`        | Lists accounts. Each account has `balanceAsOf` as an ISO string.                                                                               |
| `POST /api/finance/accounts`       | Creates an account. `balanceAsOf` is the creation time.                                                                                        |
| `PATCH /api/finance/accounts/:id`  | Validates the body with `updateFinanceAccountSchema`. Returns 404 when the account is missing. Sets `balanceAsOf` only when `balance` is sent. |
| `DELETE /api/finance/accounts/:id` | Returns 404 when the account is missing. Transactions keep their rows, and their `accountId` becomes null.                                     |

- A rename keeps `balanceAsOf`.
- Reason: Safe-to-Spend uses `balanceAsOf` as the anchor. Only a balance write moves the anchor.

## Preferences

Safe-to-Spend settings are keys of the `prefs-<userId>` setting.

| Key                | Type            | Rule                                              |
| ------------------ | --------------- | ------------------------------------------------- |
| `paydayDayOfMonth` | integer or null | From 1 to 31. Null means no payday is set.        |
| `essentialsPerDay` | number          | Zero or more, up to `MAX_FINANCE_DECIMAL_AMOUNT`. |
| `minimumBuffer`    | number          | Zero or more, up to `MAX_FINANCE_DECIMAL_AMOUNT`. |

- `src/lib/services/preferences.ts` owns the read and write of the setting.
- `loadStoredPrefs(userId?)` reads the setting. A missing id or `api-token` means the earliest user.
- `updateStoredPrefs(userId, update)` reads the setting, applies `update`, and writes the result.
- `PATCH /api/preferences` and the `updateSettings` action of `manageSafeToSpendSetup` both use `updateStoredPrefs`.
- Keys that the payload does not send keep their stored value. The `aiApiKey` encryption runs inside the route's update callback.
- Reason: one read-merge-write path keeps the other keys unchanged.
- `resolveUserCurrency` and `resolveUserTimezone` in `src/lib/services/finance.ts` read the setting through `loadStoredPrefs`.

## Safe-to-Spend

Safe-to-Spend is the amount the user can spend before the next payday. The server computes it. The result is information, not a target.

### Inputs

- Accounts: the `FinanceAccount` rows, with `type`, `balance`, `currency`, and `balanceAsOf`.
- Transactions after the anchor.
- Subscriptions and installments. See Commitments.
- Settings: `paydayDayOfMonth`, `essentialsPerDay`, and `minimumBuffer`. See Preferences.
- The current time and the user timezone.

The pure engine `computeSafeToSpend` (`src/lib/finance-safe-to-spend.ts`) reads only its input. `loadSafeToSpend` (`src/lib/services/finance-safe-to-spend.ts`) loads the rows and calls the engine.

### Account signs

| Account type     | Effect on the balance                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `cash`, `bank`   | Adds `balance`.                                                                                 |
| `credit`, `debt` | Subtracts the absolute value of `balance`. The user can enter the owed amount with either sign. |
| `savings`        | Excluded. Goal money is not spendable.                                                          |

- An account in another currency than the user currency is skipped. The result counts it in `skipped.otherCurrencyAccounts`.

### Anchor

- The anchor is the latest `balanceAsOf` of the included accounts. One anchor applies to all accounts.
- Reason: transactions have no account picker, so the app cannot place each transaction on one account.
- `shortcut` in the code: one anchor for all accounts. Upgrade to per-account anchors when transactions get an account picker.
- A transaction at or before the anchor does not change the result.

### Since-update net

The since-update net sums the transactions in the user currency that occur after the anchor.

- `income` adds its amount.
- `expense` and `saving` subtract their amount. `saving` is money set aside for goals.
- `transfer` is ignored. A transfer never changes Safe-to-Spend.
- A transaction in another currency is skipped. The result counts it in `skipped`.

### Formula

- `available` is the accounts total plus the since-update net.
- `commitmentsTotal` is the subscriptions due and the installment periods due before payday.
- `essentialsTotal` is `essentialsPerDay` times `daysUntilPayday`.
- `safeToSpend` is `available` minus `commitmentsTotal`, minus `essentialsTotal`, minus `minimumBuffer`.
- `perDay` is `max(0, safeToSpend)` divided by `daysUntilPayday`.
- For `VND`, `perDay` rounds to a whole đồng with `Math.round`. For other currencies, it rounds with `roundCurrency`.
- With a purchase, `afterPurchase` is `safeToSpend` minus the purchase amount.

### Payday

- `paydayDayOfMonth` is one day of the month, from 1 to 31.
- The next payday uses the user timezone.
- A day past the end of the month moves to the last day of that month. For example, day 31 in February gives February 28 in a common year.
- When today is the payday, the next payday is in the next month.
- `daysUntilPayday` is always at least 1. On 2026-12-31 with payday 1, the payday is 2027-01-01 and `daysUntilPayday` is 1.

### Commitments before payday

- A subscription counts each occurrence in `[todayStart, paydayStart)`. The steps use `stepRecurrenceDate`, at most 400 steps.
- An occurrence before today is assumed paid. The scheduler advances it.
- A subscription with no `dueDate` is skipped. The result counts it in `skipped.undatedSubscriptions`.
- A date-only `dueDate` counts as UTC noon. An explicit timestamp keeps its instant.
- A `one-time` rule counts at most once.
- An installment period counts when it is due before payday. An overdue unpaid period counts too.

### Statuses

| Status        | Rule                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`          | `safeToSpend` is zero or more.                                                                                                                                   |
| `short`       | `safeToSpend` is below zero. Scheduled amounts exceed the money available before payday.                                                                         |
| `needs_setup` | The payday is null, or no account is in the user currency. `missing` names `payday`, `accounts`, or both. `safeToSpend`, `perDay`, and `afterPurchase` are null. |

### Copy

- `formatSafeToSpendMessage` builds every Safe-to-Spend sentence. The card, the `getSafeToSpend` tool, and the MCP tool all use it.
- The copy states information. It never uses the words "vượt", "cảnh báo", "quá tay", or "lỗi".
- Vietnamese copy uses "mình – bạn".

### Route

- `GET /api/finance/safe-to-spend?purchase=<positive number>` requires authentication. It accepts an API token.
- A `purchase` value that is not a positive number returns 400.

## Scheduler (finance part)

`runScheduler` changes the `dueDate` of finance Items. It selects Items with `type` `finance`, `status` `active`, and a `dueDate` before now.

- The rule is the `recurrenceRule` column when it is set. Otherwise the rule is `metadata.recurring`.
- The scheduler advances `dueDate` only for a recognized rule. Matching ignores case and surrounding spaces.
  - A literal value must equal `daily`, `weekly`, `monthly`, `yearly`, or `annual`.
  - A value that contains `FREQ=DAILY`, `FREQ=WEEKLY`, `FREQ=MONTHLY`, or `FREQ=YEARLY` is recognized. `FREQ=ANNUAL` is not.
  - Other values are not advanced.
- `one-time` and `none` mean no rule. The scheduler does not advance an Item with no rule.
- The due date moves one period at a time until it is later than now. The loop stops after 1000 steps.
- Items with a null `dueDate` are never selected.
- `runScheduler` runs the fund rollover after the finance Item step and before the task and habit steps. See Funds.
- A rollover error is logged, and `runScheduler` continues with the task and habit steps.
- Reason: a failed fund copy must not block recurring tasks or habits.

## Funds

A fund is a flexible or seasonal budget. It keeps its unspent balance for the next month. A category budget keeps no balance. The decision record is `docs/decisions/2026-12-14-fund-carryover-rollover.md`.

### Type and limit

- A budget write without `envelopeType` keeps the stored type. A new budget defaults to `category`.
- Reason: the budget form sends the type only when the owner picks one, and `budget_update` takes it as an optional field.
- A switch to `category` keeps the stored `carryoverAmount`.
- Reason: a category budget ignores its stored carryover, so a switch back to a fund keeps that balance.
- Direct budget writes (`POST /api/finance/budgets`) and approved `budget_update` proposals use the same rule.
- The rollover and the balance math treat `flexible` and `seasonal` the same. The card shows each with its own label.

### Rollover

- The rollover reads the funds of the previous month, in the owner's timezone. Month keys use the owner's timezone, as the summary does.
- The rollover copies each fund into the current month with the same `limitAmount`, `currency`, and `envelopeType`.
- The copied `carryoverAmount` equals the source `remaining`. It may be negative.
- Reason: an overspent fund shows the overspend in the next month.
- The rollover copies only the previous month. A fund of an older month is not copied.
- Reason: the rollover copies last month's funds, as its code comment states.
- The rollover marks each source fund `rolledOver` in the same database transaction as the copy.
- A source fund with `rolledOver` set is never copied again.
- Reason: a fund that the owner deletes after its rollover does not return on a later run.
- The rollover never changes an existing current-month row. An existing row keeps its own values, and its source still counts as rolled over.
- Reason: the owner's row must win over the copy.
- Repeated runs in the same month copy nothing new.
- Category budgets are never copied.

### Failure

- The copy and the `rolledOver` update commit together or not at all. A failed run stores no copy and marks no source fund.
- Reason: the next run must retry the whole month, not a part of it.
- A failed run is logged, and the scheduler continues. See the scheduler section.
- Known limit: a carried balance outside the `DECIMAL(14,2)` range fails the whole batch. Every other fund of that month also stays uncopied until the owner changes or deletes that fund.
- Reason: the batch is one transaction, so one failing row fails the batch. Per-fund isolation is not in this change.

### Display

- A fund with `available` of 0 or less shows its signed balance under the label `Số dư:`. It shows no percentage and no bar.
- Reason: a percentage of 0 reads as "nothing used" and hides a shortfall.
- A fund with positive `available` shows the percentage, the bar, and `Còn lại` with its signed `remaining`.
- A fund with a non-zero carryover shows `Chuyển từ tháng trước` with that amount.
- Fund bars keep the neutral colour. A category bar turns amber at 80 percent of `available`, and orange when `spent` is above `limitAmount`.
- Reason: an overspent fund carries into the next month and is not a warning.

## Commitments

Commitments are finance Items. The database holds no commitment table. See `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`.

### Subscriptions

- A subscription has `metadata.kind` set to `subscription`. Its metadata holds `amount`, `currency`, `recurring`, and `category`.
- `Item.dueDate` holds the next payment date. The scheduler advances it when the rule is recognized.
- `manageRecurringExpense` input `nextDueDate` sets `Item.dueDate` to the instant the date string parses to. A date with no time (`YYYY-MM-DD`) parses as UTC noon. An explicit timestamp keeps its exact instant. Without a date, the due date is the current instant.
- Reason: UTC noon keeps the same civil day for offsets from UTC-12 to UTC+11. UTC midnight moves the day back for users west of UTC.
- The scheduler advances `dueDate` from the previous due date, one period at a time. A short month clamps the day to its last day.
- The scheduler does not restore the original day. A monthly due date of January 31 becomes February 28, then March 28.
- Reason: the scheduler adds one period to the stored date, so a clamped day carries forward.
- `occurredAt` is an alias of `nextDueDate`. `transactionId` is an alias of `subscriptionId`. When both names are sent, `nextDueDate` and `subscriptionId` win.
- Reason: callers written before 2026-12-12 still send these keys. Without the aliases the server dropped them silently.
- A legacy Item also counts as a subscription. It needs `metadata.subscription` set to `true`, and `metadata.recurring` set to a non-empty value other than `one-time`.
- The default category is `Hóa đơn`. It applies when `category` is missing.
- The monthly equivalent is `amount` times 30 for `daily`, times 4.33 for `weekly`, times 1 for `monthly`, and divided by 12 for `yearly`. Other values give 0.
- `manageRecurringExpense` with action `delete` sets the status to `archived`.
- `manageRecurringExpense` `update` and `delete` fail when the id is a `FinanceTransaction`. The error names `manageFinanceTransaction`.
- `manageRecurringExpense` never updates or deletes a `FinanceTransaction` row.
- Reason: recurring edits target subscription Items. Dated transaction history must not change through them, so the error points to `manageFinanceTransaction`.
- `manageRecurringExpense` `create` never blocks on a same-title match. It adds `warning` and `duplicates` to the response when a match exists.
- The `duplicates` sources are `subscription` and `legacyTransaction`. The keys are absent when no same-title item or recurring transaction exists.
- Reason: a same-title match warns and does not block. A caller can then tell an intended second subscription from a likely duplicate.

### Legacy recurring backfill

- The migration `20261212000000_backfill_legacy_recurring_subscriptions` runs once in `build:vercel`. It creates subscriptions from legacy recurring transactions.
- The source rows are the expense transactions that exist when the migration runs. Their `recurringRule` must be `daily`, `weekly`, `monthly`, or `yearly`.
- The title is the trimmed `note`. When `note` is empty, the title is the trimmed `category`. Rows with an empty title create nothing.
- The migration compares titles after trimming and lowercasing. It takes the latest row of each title, by `occurredAt`, then by `id`.
- The migration skips a title when an active finance Item with the same title already has subscription metadata. Metadata counts when its top-level `kind` is `subscription`. It also counts when its top-level `subscription` is `true` and its top-level `recurring` is a non-empty value other than `one-time`.
- Nested keys do not count. Metadata that is not a JSON object does not count, and it does not stop the migration.
- Reason: the skip matches the subscription rule of the application (`isSubscriptionMeta`).
- Each new Item has the id `legacysub_<txId>`, where `<txId>` is the id of the latest row.
- Each new Item has `metadata.legacyTransactionId` set to `<txId>`.
- Each new Item has `dueDate` set to the latest `occurredAt` of its title.
- The migration updates no `FinanceTransaction` row and deletes none.
- Reason: each row counted as a real payment in its month.
- Running the SQL again adds no rows.
- Recurring transactions logged after the migration runs do not create subscriptions.
- Reason: see `docs/decisions/2026-12-12-legacy-recurring-backfill.md`.

### Installments

- An installment has `metadata.kind` set to `installment`. Its metadata holds `total`, `months`, `amount` (the monthly amount), `currency`, `provider`, and `paidCount`.
- `Item.startDate` holds the first payment date.
- `remainingCount` equals `months` minus `paidCount`. `remainingAmount` equals `remainingCount` times the monthly amount.
- `dueDate` equals `startDate` plus `paidCount` calendar months. It is null when the installment is finished.
- Month arithmetic uses UTC (`addUtcMonths` in `src/lib/finance-commitments.ts`). A day that does not exist in the target month moves to the last day of that month.
- Reason: browser and server can run in different time zones. UTC arithmetic gives both the same due date.
- `paidCount` stays between 0 and `months`. Every write clamps it to this range.
- Reason: not stated in the code.
- The monthly amount is the explicit `amount` when it is above zero. Otherwise it is `total` divided by `months`. The result rounds to a whole number for `VND` and to two decimals for other currencies.
- An installment is finished when `paidCount` equals `months`. Its status becomes `done`, and it leaves the summary.
- The metadata of an installment has no `recurring` key. The code removes that key on every write.
- Reason: `runScheduler` advances only items with a recognized rule. An installment without a `recurring` key is never advanced.
- `runScheduler` does not advance installments, because they have no recurrence rule.
- A payment raises `paidCount` by one. Paying a finished installment throws `Installment already fully paid.` The pay route returns 409 for it.
- A payment also creates one expense transaction, unless `logTransaction` is `false`. The transaction has category `Trả góp`, and its note is the title of the installment.
- Reason: each paid period needs exactly one ledger expense. The status change and the expense insert commit together, so a failed insert leaves the period unpaid.
- An update keeps the current monthly amount when `amount` is omitted.

### BNPL totals

- A BNPL purchase is an installment with `provider` set. Examples are SPayLater, Kredivo, and Home PayLater.
- A BNPL purchase is logged only as an installment. It is never also logged as a full expense.
- `fee` is `months` times the explicit `amount`, minus `total`, and never below 0. It is 0 when `amount` is not explicit.
- `fee` is also 0 when the explicit `amount` equals the rounded default. The rounded default is `total` divided by `months`, rounded as the currency requires.
- Reason: the default monthly amount is `total` divided by `months`. The default never creates a fee.
- `obligationTotal` is `total` plus `fee`. It is the full cost of the purchase.
- The installment has three separate amounts:
  - `obligationTotal`: the full cost.
  - `remainingAmount`: the amount still owed.
  - `dueBeforePayday`: the cash held for the current pay cycle.
- `obligationTotal` is at least `remainingAmount`. `remainingAmount` is at least `dueBeforePayday`. `dueBeforePayday` is at least 0.
- Example: a total of 1,140,000 with 3 months and an amount of 400,000 gives an `obligationTotal` of 1,200,000 and a `fee` of 60,000.
- Paying a period raises `paidCount`. When the payment logs an expense, the held amount moves into the since-update net. Safe-to-Spend does not change.
- Reason: the held amount counts once. It leaves the commitments and enters the transactions.

### Installment payment route

- `POST /api/finance/installments/:id/pay` requires authentication. The body is validated by `payInstallmentSchema`: `logTransaction`, `occurredAt`, and `expectedPaidCount` are optional.
- The route calls `payInstallmentItem`. The MCP pay action and the browser pay action both use this function.
- The route returns the saved installment and `transactionId`. `transactionId` is null when `logTransaction` is `false`.
- The route returns 404 when the installment is missing or is not a finance installment.
- The route returns 409 when the installment is already finished. It also returns 409 when `expectedPaidCount` differs from the stored `paidCount`.
- Reason: a stale confirmation must not advance the installment for a period the user did not review.
- The route returns 409 when a concurrent pay changes the row first.
- The route returns 400 when `occurredAt` is not a valid date. It also returns 400 when a logged amount is above `999999999999.99`, has more than two decimal places, or when the currency is empty.
- Reason: the expense amount must fit the `Decimal(14,2)` ledger column. The check runs before any write.
- The amount and currency checks run only when `logTransaction` is not `false`.
- `payInstallmentItem` runs in one database transaction. It checks the amount, its decimal places, and the currency first. It then updates the Item only when its status, metadata, and `dueDate` still match the values it read. Then it inserts the expense.
- Reason: if the expense insert fails, the Item update rolls back too.

### Installment write rules on Item routes

- `POST /api/items`, `PATCH /api/items/:id`, and `POST /api/inbox` apply `normalizeInstallmentItemWrite` to finance Items with `metadata.kind` set to `installment`.
- Reason: the generic Item routes accept any metadata. Without this step, a stored installment could break the rules above.
- Metadata can be an object or a JSON string. Invalid JSON on a finance Item returns 400.
- `total` must be a positive number. `months` must be an integer from 1 to 360. `amount` must be zero or more. `paidCount` must be a number. Otherwise the route returns 400.
- A non-empty `recurrenceRule` returns 400. An installment has no recurrence rule.
- The route derives `dueDate` and `status` from the stored fields. It clamps `paidCount` and removes `recurring`.
- An explicit `archived` status stays `archived`.
- An archive-only patch on invalid installment metadata sets `archived` and keeps the stored `dueDate`.

#### Partial PATCH metadata merge

- On an installment, a metadata object or JSON string without `kind` merges into the stored metadata.
- A metadata value with `kind` set to `installment` also merges into the stored metadata.
- A sent key replaces the stored value of that key. A key that is not sent keeps its stored value.
- A `PATCH` that omits `startDate` uses the stored `startDate`.
- Reason: not stated in the code.

#### Clearing values

- `provider: null` or `provider: ""` removes `provider`. A value with only spaces counts as empty.
- `currency: ""` removes `currency`. Reads then use the default currency.
- `amount: 0` replaces the stored monthly amount with the default. The default is `total` divided by `months`.
- `total`, `months`, and `amount` reject `null`. The route returns 400.
- Reason: not stated in the code.

#### Kind and metadata replacement

- A `kind` value other than `installment` replaces the stored metadata with the sent metadata. This includes `kind: null`.
- The stored installment fields that are not sent are lost.
- The Item stops being an installment after that write. Its stored `startDate`, `dueDate`, and `status` stay unless the PATCH sets them.
- Reason: not stated in the code.
- `metadata: null` or an empty `metadata` string removes the metadata. The Item stops being an installment.
- An Item that is not an installment becomes one when the sent metadata has `kind` set to `installment`. The sent metadata must then pass every installment rule above.
- A `type` change to a value other than `finance` writes only the type, unless the PATCH also sends metadata.

#### Unrelated PATCH

- A PATCH that sends none of `metadata`, `type`, `status`, `startDate`, `dueDate`, or `recurrenceRule` writes only the fields it sends.
- On an installment, a PATCH that sends no state field writes only the fields it sends. It skips the derived rewrite and the snapshot check.
- A non-empty `recurrenceRule` in that PATCH still returns 400.
- Reason: not stated in the code. The write sets only the sent fields, so it does not change `paidCount`, `dueDate`, or `status`.

#### State PATCH snapshot guard

- A PATCH that sends a state field runs in one database transaction. It reads the Item first, then writes.
- The guard applies when the Item is an installment before the PATCH or after it.
- The write matches only when `id`, `type`, `status`, `metadata`, `startDate`, `dueDate`, and `recurrenceRule` equal the snapshot.
- When the row no longer matches the snapshot, the route returns 409. The message is `Installment state changed; please refresh and retry.`
- The guard compares the stored row only. It does not compare values that a client read earlier.
- Reason: not stated in the code.

#### Amount precision

- A positive `amount` must have at most two decimal places. The check applies to every currency.
- The check uses the monthly amount in effect after the write. A stored amount with more decimals also fails a state PATCH.
- The check runs on `POST /api/items`, `POST /api/inbox`, a state PATCH, `manageInstallment` create and update, and the browser form.
- The check does not run on an unrelated PATCH.
- The check does not apply to `total`. `total` has no decimal-place limit.
- The error message is `Installment 'amount' must have at most 2 decimal places.`
- Reason: the rule matches the `Decimal(14,2)` scale of finance amounts (`src/lib/finance-commitments.ts`).

### Fixed monthly total

- `totals.fixedMonthly` equals the sum of the subscriptions' monthly equivalents plus the sum of the active installments' monthly amounts, rounded to two decimals.
- The total adds amounts in different currencies. The code comment marks this as a shortcut.

## AI and MCP tools

- `buildFinanceTools` (`src/lib/ai/finance-tools.ts`) and `buildFinanceTransactionTools` (`src/lib/ai/finance-transaction-tools.ts`) are both spread into `buildManagerTools` (`src/lib/ai/tools.ts`).
- `buildFinanceTools` registers the savings goal, subscription, and installment tools. `buildFinanceTransactionTools` registers `logFinanceTransaction` and `manageFinanceTransaction`.
- The MCP server wraps `buildManagerTools`, so AI and MCP both receive every finance tool.
- `POST /api/slack/events` runs the manager agent only for the Slack user in `SLACK_ALLOWED_USER_ID`. When the variable is unset or blank, the route runs no agent and returns `ok`.
- Reason: the signature check proves that Slack sent the request. It does not prove which user sent the message.
- `logFinanceTransaction` takes exactly one of `amount` or `amountText`. Sending both, or neither, writes nothing.
- `amountText` is VND only. A `confirm` parse returns `needsConfirmation` with `suggestedAmount` and writes nothing.
- Every write checks the maximum amount and two decimal places first. Logged rows are collected in `loggedTransactions` and returned by `runManagerAgent`.
- `logFinanceTransaction` logs one transaction. Its response includes `budgetSummary`. The `spent` value sums the category's expenses in the transaction's month, as `occurredAt >= start AND occurredAt < end`, in the user's timezone.
- `logFinanceTransaction` lives in `src/lib/ai/finance-transaction-tools.ts`. Its category match trims and lowercases both sides with literal equality, as described under Budgets.
- `manageCoolingOffCart` (`src/lib/ai/cooling-off-tools.ts`) runs the actions `park`, `list`, `buy`, and `drop`. See Cooling-off cart.
- `manageFinanceTransaction` runs the actions `update`, `delete`, and `repay` on one `FinanceTransaction` by id. It works on ordinary and recurring transaction rows.
- `update` changes only the sent fields. `delete` hard-deletes the row. It does not archive the row. `repay` records a bill-split repayment on an `expense` row.
- `manageSavingsGoal` runs the actions `create`, `contribute`, `update`, and `archive`. `contribute` adds to `current`. It also logs one `saving` transaction with category `Tiết kiệm`, unless `recordTransaction` is `false`.
- `manageRecurringExpense` runs the actions `list`, `create`, `update`, and `delete`. `delete` archives the Item.
- `list` returns `{ action, count, subscriptions }`. It uses the same serializer as the monthly summary (`listActiveCommitments` in `src/lib/services/finance.ts`).
- `manageInstallment` runs the actions `list`, `create`, `update`, `pay`, and `archive`. `list` returns only active installments. `pay` calls `payInstallmentItem`.
- `manageInstallment` `create` and `update` reject an `amount` with more than two decimal places.
- Lookup finds an Item by id, or by title. The title match is exact, case-insensitive, and trimmed.

### Lookup rules

| Kind         | Title lookup                                                                | Id lookup                                             |
| ------------ | --------------------------------------------------------------------------- | ----------------------------------------------------- |
| Savings goal | Matches Items that are not archived. Two or more matches return the oldest. | Matches archived Items too.                           |
| Subscription | Matches active Items only. Two or more matches throw an error.              | Rejects archived Items.                               |
| Installment  | Matches active Items only. Two or more matches throw an error.              | Rejects archived Items. Returns a `done` installment. |

- The id lookup returns a `done` installment on purpose. The pay action uses this result to refuse a payment after the last period.
- Reason: the pay action needs the stored state to report that the installment is already fully paid.
- For subscriptions and installments, two or more title matches throw an error. The error asks for an explicit id field.
- For savings goals, two or more title matches return the oldest match. No error is thrown.

### Safe-to-Spend tools

- `buildSafeToSpendTools` (`src/lib/ai/safe-to-spend-tools.ts`) is spread into `buildManagerTools`.
- `getSafeToSpend` is read-only. It takes an optional `purchaseAmount`. It returns the result and `message`, the sentence from `formatSafeToSpendMessage`.
- `manageSafeToSpendSetup` runs `listAccounts`, `createAccount`, `updateAccount`, `deleteAccount`, and `updateSettings`.
- Account actions call the account service (`src/lib/services/finance-accounts.ts`). They set `balanceAsOf` the same way as the routes.
- `updateSettings` calls `updateStoredPrefs`. It changes only the keys it receives.
- A BNPL balance is not an account. The tool description sends BNPL to `manageInstallment`.
- `findFinanceTransactions` (`src/lib/ai/finance-transaction-tools.ts`) is read-only. It matches `query` against note and category, ignoring case. It filters by `kind` and `sinceDays`, which defaults to 30 and has a maximum of 90. `limit` defaults to 10 and has a maximum of 20. It returns the newest rows first.
- `triageChaos` (`src/lib/ai/capture-tools.ts`) logs an expense only for a `sure` amount. It logs in VND with the default category `Khác`. An unsure amount becomes an inbox idea and a `needsConfirm` row. Reason: an unsure amount is never logged as money.
- `logFrictionless` (`src/lib/ai/capture-tools.ts`) applies the same expense rule to its `expenses` part.
- The MCP server exposes 34 tools. The MCP test checks this count.

### Bill split and repayment

- For a shared bill, the agent asks once: "Bạn trả phần mình hay ứng cả bàn?"
- When the user pays a share, the agent logs only that share.
- When the user fronts the whole bill, the agent logs the full amount with the note "ứng cả bàn".
- When friends repay the fronted bill, the agent finds the original expense with `findFinanceTransactions`.
- The agent records the repayment with `manageFinanceTransaction` using `action: "repay"`, `transactionId`, and the repaid `amount`. Optional `occurredAt` defaults to now.
- `repay` accepts only an `expense` row. `amount` must be positive, have at most two decimal places, and not exceed the original expense.
- `manageFinanceTransaction` finds the anchor in the expense currency with `findSafeToSpendAnchor` and calls `resolveBillSplitRepayment`.
- When an anchor exists, the bill is at or before `balanceAsOf`, and the repayment arrives after `balanceAsOf`, `repay` uses `mode: "income"`. It logs an `income` row for the repaid sum in the same currency and leaves the original expense unchanged.
- The new `income` row copies `projectId` and defaults `category` to the original category. Its default note is `"Hoàn tiền chia bill: <original note>"`, or `"Hoàn tiền chia bill"` when the original note is empty.
- Reason: the balance anchor already reflects the pre-anchor expense, so the new `income` row adds the repaid cash to Safe-to-Spend.
- When the bill is after `balanceAsOf`, no anchor exists, or the repayment is at or before `balanceAsOf`, `repay` uses `mode: "lower_expense"`. It lowers the original expense by the repaid sum and creates no `income` row.
- In `lower_expense` mode, the remaining expense must stay above 0. The tool rejects a repayment equal to the full bill. The caller deletes the expense only when the user's share was 0.
- Reason: a post-anchor expense already enters the since-update net, so lowering it avoids counting the repayment twice.
- There is no debt ledger, no per-person tracking, and no `ReciprocityEntry`. These are out of scope.

### System prompt rules

`buildSystemPrompt` (`src/lib/ai/agent.ts`) states these rules for the agent:

- `getSafeToSpend` and `findFinanceTransactions` are read tools.
- `manageSafeToSpendSetup` runs at once, like the other write tools.
- For a question about the spendable amount or a purchase, the agent calls `getSafeToSpend` with `purchaseAmount`. It answers with the number as information, not as a target.
- For a bill-split repayment, the agent calls `findFinanceTransactions` and then `manageFinanceTransaction` with `action: "repay"`. The prompt states the `balanceAsOf` rule: pre-anchor bills repaid after `balanceAsOf` create `income`, and post-anchor bills lower the expense with no `income`.
- The agent follows the BNPL rule. It logs the purchase only as an installment and states "N kỳ × X = tổng", with the fee when the fee is above 0.
- The agent speaks Vietnamese as "mình – bạn".

## Slack undo

- After a Slack agent run logs one or more transactions, `postTransactionUndo` (`src/lib/slack/transaction-undo.ts`) posts one message in the thread. The Slack turn calls it after the proposal cards (`src/lib/slack/agent-turn.ts`).
- The message has one "Hoàn tác" button for each logged transaction. The button has no `style`, so it is never red.
- The message fallback text is "Đã ghi <n> giao dịch".
- A run that logs nothing posts no message. Reason: no transaction means nothing to undo.
- Each button has `action_id` `tx_undo:<id>`. The interactions route (`src/routes/api/slack/interactions.ts`) deletes that one row with `deleteMany`.
- The button works only when `SLACK_ALLOWED_USER_ID` is set and equals the Slack user who clicked. Otherwise the click is ignored.
- Reason: Slack signs every click. The shared check accepts any user when the variable is blank, so undo adds its own check.
- A first click replies "Đã hoàn tác giao dịch này.". A repeat click replies "Giao dịch này đã được xoá trước đó.". A repeat click deletes nothing.
- Undo deletes only the expense row. A cooling-off item bought with `buy` stays `done`. Its `metadata.transactionId` still names the deleted row.
- Reason: undo reverses only the ledger write. The owner's decision to buy stays recorded, so the cart item stays done.
- The button stays on the message after undo. The message is not edited.
- Undo covers new rows only. It does not cover `manageFinanceTransaction` updates or repayments.

## Cooling-off cart

The cooling-off cart holds an unplanned purchase for 24 or 48 hours. The owner parks it with one reason line. The web card shows it on the Finance page. The `list` action returns it only when the owner asks.

- A parked purchase is a finance Item with `commitment` `want`, status `active`, and `dueDate` null.
- `metadata` holds `kind` `cooling_off`, `reason`, `currency`, `coolingOffUntil`, and `amount` when a clear amount exists.
- Reason: a parked purchase is not spending. See `docs/decisions/2026-12-14-cooling-off-cart-as-item.md`.
- `park` needs a `title` and a `reason`. The reason has one line of 1 to 200 characters.
- `park` takes `hours` of 24 or 48. The default is 24.
- `park` returns this line, and the agent replies with it verbatim: "Mình đã cất món này. Nếu ngày mai vẫn cần, bạn mở lại danh sách.".
- `park` with an unclear `amountText` stores no amount. `buy` asks for the amount later.
- `list` returns active cooling-off items. Each item has `cooling`, which is true while `coolingOffUntil` is in the future.
- `buy` runs `buyCoolingOffItem` (`src/lib/services/cooling-off.ts`). It writes one expense and sets the item `done` in one database transaction.
- `buy` also sets `metadata.transactionId` on the item. The expense category defaults to "Mua sắm". The note is the item title.
- `buy` uses the parked amount only when the caller omits both `amount` and `amountText`.
- Reason: a stated amount must never give way to the parked price.
- An unclear `amountText` on `buy` returns `needsConfirmation` and writes nothing.
- If the item is no longer active when it closes, the expense rolls back. The call returns an error.
- Reason: a repeated or parallel buy must not record the same expense twice.
- `buy` and `drop` on an item that is not an active cooling-off item return an error and write nothing.
- `drop` sets the item status to `archived`.
- The web card "Giỏ hạ nhiệt" (`src/components/life-os/finance-cooling-off-card.tsx`) shows active cooling-off items.
- The card is hidden only after a successful load returns no active item. While loading, or after a failed load, it shows a loading line or an error with retry.
- Reason: a failed load must not look like an empty cart.
- "Vẫn mua" calls `POST /api/finance/cooling-off`. That route runs the same `buyCoolingOffItem`, with source `manual`. An amount is needed when the item has none.
- "Bỏ" archives the item.
- While cooling, the card shows "Cất đến <time>" in the owner's timezone. It uses neutral colours and shows no countdown or count badge.
- Invariant: no reminder, notification, or scheduler path reads these items. Their `dueDate` is null, and `runScheduler` selects only items with a due date.
- Reason: a parked item must not return on its own. Report §4.4 asks for no buy-again nudges.
- Invariant: parked items change no totals and no Safe-to-Spend value.
- `ItemCard` shows no minus sign for `cooling_off` items.
- After the cooling period ends, the item stays in the list with no extra cue.
- Reason: report §4.4 asks for no buy-again nudges.

## UI

- `FinanceTransactionsCard` (`src/components/life-os/finance-transactions-card.tsx`) lists the month's transactions. Each row has an edit button and a delete button.
- Inline edit sends one PATCH with only the fields the owner changed. Cancel sends nothing.
- Reason: the PATCH changes only what the owner edited.
- A successful save refreshes the finance and stats queries.
- `FinanceRecurringCard` ("Chi phí định kỳ") creates, edits, and archives subscriptions. Each row shows "Kỳ tới" (next due date). The card total sums the monthly equivalents of its rows.
- `FinanceInstallmentsCard` ("Trả góp") creates, edits, pays, and archives installments.
- Pay shows the confirm action "Đã trả kỳ này" and the checkbox "Ghi vào chi tiêu". The checkbox is checked by default. A checked box also creates the expense transaction.
- The browser pays through `POST /api/finance/installments/:id/pay`. It does not rebuild installment metadata.
- The edit form sends `provider` as `null` when the field is empty. The server then removes the stored provider.
- The form rejects a monthly amount with more than two decimal places.
- `FinanceSavingsGoalsCard` shows a checkbox for recording a transaction. The checkbox is checked by default.
- `FinanceOverview` shows the "Cố định/tháng" tile from `totals.fixedMonthly`.
- The dashboard finance text appends ` · <amount> fixed/mo` using `fixedMonthly`.

### Safe-to-Spend UI

- `FinanceSafeToSpendCard` (`src/components/life-os/finance-safe-to-spend-card.tsx`) sits at the top of `FinanceOverview`, above the KPI strip. It reads `useSafeToSpend()`.
- The card has three states: `ok`, `short`, and `needs_setup`. Its sentence is `formatSafeToSpendMessage(result)`. The card holds no other wording.
- A collapsible breakdown shows the cash total, the fixed commitments, the essentials, and the buffer.
- The card has no progress bar, gauge, or goal target. It shows information only.
- Loading and error states use `getFinanceQueryState`, as the other finance cards do.
- The setup editor (`src/components/life-os/finance-safe-to-spend-setup.tsx`) opens from the card. It lists accounts with name, type, balance, and "cập nhật lúc" from `balanceAsOf`. It also edits the three Safe-to-Spend settings.
- One save sends a PATCH only for each account whose balance or name changed. It then sends the settings PATCH.
- The editor compares each draft with the snapshot it was seeded from, not with the live list. A refetch never turns an untouched balance into a write.
- Reason: a PATCH without a balance does not move `balanceAsOf`. A repeated save changes no anchor.
- Each row uses the account's stored currency for its input step and unit. The display currency is only the default for a new account.
- Bank and cash rows accept a signed balance. Credit and debt rows accept zero or more, and show the absolute value.
- A delete is staged until Save. The row names the account and says that its transactions keep their rows and lose the account link. Undo restores the account before Save.
- Reason: a sent DELETE cannot be undone by Cancel.
- The editor checks payday from 1 to 31.
- A 401 response shows a sign-in prompt and keeps the drafts open. Other failures show a short Vietnamese message, never raw JSON.
- The pure planner `src/components/life-os/finance-safe-to-spend-setup-plan.ts` builds the creates, patches, staged deletes, and settings patch. It holds no React state.
- The card's "Xem các khoản này" action moves focus to the `#finance-commitments` region.
- The Safe-to-Spend mutations invalidate `["finance"]`, so the card refreshes after a save.
- `FinanceInstallmentRow` (`src/components/life-os/finance-installment-row.tsx`) shows "N kỳ × X = tổng". It adds "(gồm phí Y)" when `fee` is above 0.
- The row shows "Đã giữ X cho kỳ này" when `dueBeforePayday` is above 0. It shows nothing when the Safe-to-Spend data has no row for the installment.

## Module ownership

| Module                                                               | Owns                                                                                                                                   |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/finance-safe-to-spend.ts`                                   | The pure engine, result types, `findSafeToSpendAnchor`, `resolveBillSplitRepayment`, and `formatSafeToSpendMessage`. Client-safe.      |
| `src/lib/services/finance-safe-to-spend.ts`                          | Loads the rows for the engine. Server only.                                                                                            |
| `src/lib/services/finance-accounts.ts`                               | Account validation, writes, and `balanceAsOf`. The route and the AI tool both call it.                                                 |
| `src/lib/services/preferences.ts`                                    | Reads and writes the `prefs-<userId>` setting.                                                                                         |
| `src/lib/recurrence.ts`                                              | Recurrence rules and date steps, shared by the scheduler and the engine.                                                               |
| `src/lib/finance-commitments.ts`                                     | Installment state, `fee`, and `obligationTotal`.                                                                                       |
| `src/lib/services/finance.ts`                                        | The monthly summary and `FinanceServiceError`.                                                                                         |
| `src/lib/ai/safe-to-spend-tools.ts`                                  | The Safe-to-Spend AI and MCP tools.                                                                                                    |
| `src/lib/ai/finance-transaction-tools.ts`                            | The `logFinanceTransaction`, `findFinanceTransactions`, and `manageFinanceTransaction` (including `action: "repay"`) AI and MCP tools. |
| `src/lib/ai/cooling-off-tools.ts`, `src/lib/services/cooling-off.ts` | The `manageCoolingOffCart` tool, and the one purchase function that the tool and the web card share.                                   |
| `src/lib/currency.ts`                                                | `parseVietnameseAmount` and `parseTxAmountInput`. Client-safe. See Amount parsing.                                                     |
| `src/components/life-os/finance-safe-to-spend-setup-plan.ts`         | The setup editor's pure save planner and mutation error text. No React state.                                                          |

## Invariants

- Commitments are finance Items. The decision record gives the reason.
- `0 <= paidCount <= months`, and `remainingCount` equals `months` minus `paidCount`.
- Archived Items do not appear in the summary or in title lookups. A savings goal is the exception for id lookups.
- Transaction totals (`income`, `expense`, `saving`, `net`) read `FinanceTransaction` rows only. Legacy finance Items with `metadata.kind` set to `income` or `expense` never count toward transaction totals. Active legacy Items that match the subscription rule still count toward `totals.fixedMonthly`, whatever their `metadata.kind` value.
- Every finance month query uses `occurredAt >= start` and `occurredAt < end`, in the user's timezone.
- Installment metadata has no `recurring` key.
- The summary lists subscriptions and installments for every month.
- `runScheduler` does not change installments.
- A paid installment period has exactly one expense, or none when `logTransaction` is `false`.
- A PATCH without a state field does not rewrite installment metadata, `dueDate`, or `status`.
- A state PATCH returns 409 when the stored row changed after the PATCH read it.
- A positive installment `amount` written through the installment rules has at most two decimal places.
- A same-title warning never blocks a create.
- The backfill migration never updates or deletes a `FinanceTransaction` row.
- `manageRecurringExpense` never updates or deletes a `FinanceTransaction` row.
- A transfer never changes Safe-to-Spend.
- A transaction at or before the anchor never changes Safe-to-Spend.
- A date-only billing date stores UTC noon. An explicit timestamp keeps its exact instant.
- A setup editor account delete runs only on Save.
- Paying an installment period that logs an expense leaves Safe-to-Spend unchanged.
- `obligationTotal` is at least `remainingAmount`, `remainingAmount` is at least `dueBeforePayday`, and `dueBeforePayday` is at least 0.
- `perDay` is never below 0. `status` is `short` exactly when `safeToSpend` is below 0.
- `daysUntilPayday` is always at least 1.
- `balanceAsOf` changes only when an account write includes `balance`.
- The Safe-to-Spend card, the setup editor, and the Safe-to-Spend installment amount lines use no red or destructive styling.
- The Safe-to-Spend copy comes only from `formatSafeToSpendMessage`.
- Safe-to-Spend has no debt ledger, receivable list, per-person field, or `ReciprocityEntry`.
- A bill-split repayment logs `income` only when the bill is at or before an existing `balanceAsOf` anchor and the repayment arrives after it. The original expense stays unchanged.
- Every other bill-split repayment lowers the original expense and creates no `income` row. The remaining expense must stay above 0.
- A category budget's `available` equals its `limitAmount`. Reason: category budgets never carry a balance.
- Only the rollover writes `carryoverAmount`. Reason: a carryover is the balance copied from the previous month.
- A budget write changes `envelopeType` only when the request sends it. Reason: a limit update must keep the fund type.
- A source fund is copied at most once. Reason: the `rolledOver` flag stays set after the copy.
- A deleted fund does not return through the rollover. Reason: its source fund stays marked as rolled over.
- The rollover never overwrites a current-month row. Reason: the owner's row keeps its own values.
- No code path creates a fund without an owner write or a rollover copy. Reason: the owner chooses each fund.
- Safe-to-Spend reads no budget rows. Reason: `loadSafeToSpend` loads only accounts and transactions, and the engine reads only its input.
- A failed rollover does not stop `runScheduler`. Reason: recurring tasks and habits must still advance.
- A `logFinanceTransaction` call with both or neither of `amount` and `amountText` writes no row.
- A `logFinanceTransaction` call whose parse is `confirm` writes no row.
- Reason: an ambiguous amount must never reach the ledger. The owner confirms it first.
- `source` is set on create only. A PATCH cannot set or change it.
- A cooling-off buy writes its expense and closes its item together, or neither happens.
- A Slack undo button deletes only the transaction it names. Only the configured owner can click it.
- A parked cooling-off item creates no reminder and changes no totals.

## Related decisions

- `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`
- `docs/decisions/2026-12-12-legacy-recurring-backfill.md`
- `docs/decisions/2026-12-13-safe-to-spend-balance-anchor.md`
- `docs/decisions/2026-12-14-fund-carryover-rollover.md`
- `docs/decisions/2026-12-14-cooling-off-cart-as-item.md`
