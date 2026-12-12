# Finance

The finance domain tracks money transactions, monthly budgets, savings goals, subscriptions, and installments (Trả góp). Read this page to find the entry points, the monthly summary rules, and the contracts for commitments.

## Terms

- **Item**: a row in the `Item` table. Finance rows have `type` set to `finance`.
- **Transaction**: a `FinanceTransaction` row. Its `kind` is `income`, `expense`, `transfer`, or `saving`.
- **Subscription**: a finance Item that repeats a payment. Its `metadata.kind` is `subscription`.
- **Installment** (Trả góp): a finance Item that splits one total into equal monthly payments.
- **Commitment**: a subscription or an installment.
- **Savings goal**: a finance Item with `metadata.kind` set to `goal`.
- **Monthly equivalent**: a subscription amount converted to one month.
- **Fixed monthly total**: `totals.fixedMonthly`. It sums the monthly equivalents of the subscriptions and the monthly amounts of the active installments.

## Entry points

| Entry point | Code | Purpose |
| --- | --- | --- |
| `GET /api/finance/summary?month=YYYY-MM` | `src/routes/api/finance/summary.ts` | Returns the monthly summary. |
| `GET`, `POST /api/finance/transactions` | `src/routes/api/finance/transactions/index.ts` | Lists or creates transactions. |
| `PATCH`, `DELETE /api/finance/transactions/:id` | `src/routes/api/finance/transactions/$id.ts` | Updates or deletes one transaction. |
| `computeMonthlySummary`, `getMonthlyFinanceSummary` | `src/lib/services/finance.ts` | Build the monthly summary. |
| Commitment rules | `src/lib/finance-commitments.ts` | Pure rules for subscriptions and installments. The UI imports this module. |
| `buildFinanceTools` | `src/lib/ai/finance-tools.ts` | AI and MCP tools for savings goals, subscriptions, and installments. |
| `logFinanceTransaction` | `src/lib/ai/tools.ts` | AI and MCP tool that logs one transaction. |
| `runScheduler` | `src/lib/services/scheduler.ts` | Advances the due date of recurring finance Items. |
| Finance UI | `src/components/life-os/finance-overview.tsx`, `finance-recurring-card.tsx`, `finance-installments-card.tsx`, `finance-savings-goals-card.tsx` | Shows the month, subscriptions, installments, and savings goals. |

## Monthly summary

`getMonthlyFinanceSummary` reads the rows. `computeMonthlySummary` builds the summary from them. The summary currency is the user currency setting, and it defaults to `VND`.

### Month

- The month uses the form `YYYY-MM`. A missing or invalid month resolves to the current month.
- The current month follows the `USER_TIMEZONE` variable. The variable falls back to `UTC` when it is unset or invalid.
- The month range runs from the first millisecond to the last millisecond of the month, in UTC.

### Totals

| Value | Rule |
| --- | --- |
| `income`, `expense`, `saving` | Sums of the month's transactions of each kind. `transfer` rows are not summed. |
| `net` | `income` minus `expense`. `saving` does not change `net`. |
| Each total | Rounded to two decimals. |
| `fixedMonthly` | See the fixed monthly total below. |

### Budgets

A budget applies to one category in one month. `spent` sums the month's expenses in that category. Category names compare after trimming and lowercasing. `remaining` equals `limitAmount` minus `spent`. `percent` rounds `spent` divided by `limitAmount` times 100. It is 0 when `limitAmount` is zero or less.

### Savings goals

- A savings goal is a finance Item with `metadata.kind` set to `goal` and a status other than `archived`.
- The summary lists every savings goal. The list does not depend on the month.
- `target` comes from `metadata.target`. It falls back to `metadata.amount` when `target` is missing.

### Subscriptions and installments

- The summary lists every active subscription and every active installment. The lists do not depend on the month.
- Archived Items do not appear in the summary.

### Transactions

- `transactions` lists the transactions of the month, newest first.
- A transaction counts in the month that contains its `occurredAt` value.

## Transaction routes

| Route | Behaviour |
| --- | --- |
| `GET /api/finance/transactions` | Returns up to 500 transactions. A `month` value limits the result to that month. |
| `POST /api/finance/transactions` | Validates the body. An unknown `accountId` returns 400. |
| `PATCH /api/finance/transactions/:id` | Returns 404 when the transaction is missing. |
| `DELETE /api/finance/transactions/:id` | Returns `{ ok: true }`, even when the id is missing. |

## Scheduler (finance part)

`runScheduler` changes the `dueDate` of finance Items. It selects Items with `type` `finance`, `status` `active`, and a `dueDate` before now.

- The rule is the `recurrenceRule` column when it is set. Otherwise the rule is `metadata.recurring`.
- `one-time` and `none` mean no rule. The scheduler does not advance an Item with no rule.
- The due date moves one period at a time until it is later than now. The loop stops after 1000 steps.
- Items with a null `dueDate` are never selected.

## Commitments

Commitments are finance Items. The database holds no commitment table. See `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`.

### Subscriptions

- A subscription has `metadata.kind` set to `subscription`. Its metadata holds `amount`, `currency`, `recurring`, and `category`.
- `Item.dueDate` holds the next payment date. The scheduler advances it.
- A legacy Item also counts as a subscription. It needs `metadata.subscription` set to `true`, and `metadata.recurring` set to a value other than `one-time`, with a non-empty value.
- The default category is `Hóa đơn`. It applies when `category` is missing.
- The monthly equivalent is `amount` times 30 for `daily`, times 4.33 for `weekly`, times 1 for `monthly`, and divided by 12 for `yearly`. Other values give 0.
- `manageRecurringExpense` with action `delete` sets the status to `archived`.

### Installments

- An installment has `metadata.kind` set to `installment`. Its metadata holds `total`, `months`, `amount` (the monthly amount), `currency`, `provider`, and `paidCount`.
- `Item.startDate` holds the first payment date.
- `remainingCount` equals `months` minus `paidCount`. `remainingAmount` equals `remainingCount` times the monthly amount.
- `dueDate` equals `startDate` plus `paidCount` months. It is null when the installment is finished.
- `paidCount` stays between 0 and `months`. Every write clamps it.
- The monthly amount is the explicit `amount` when it is above zero. Otherwise it is `total` divided by `months`. The result rounds to a whole number for `VND` and to two decimals for other currencies.
- An installment is finished when `paidCount` equals `months`. Its status becomes `done`, and it leaves the summary.
- The metadata of an installment has no `recurring` key. The code removes that key on every write.
- `runScheduler` does not advance installments, because they have no recurrence rule.
- A payment raises `paidCount` by one. Paying a finished installment throws `Installment already fully paid.`
- A payment also creates one expense transaction, unless `logTransaction` is `false`. The transaction has category `Trả góp`, and its note is the title of the installment.
- An update keeps the current monthly amount when `amount` is omitted.

### Fixed monthly total

- `totals.fixedMonthly` equals the sum of the subscriptions' monthly equivalents plus the sum of the active installments' monthly amounts, rounded to two decimals.
- The total adds amounts in different currencies. The code comment marks this as a shortcut.

### Recurring transactions

- A transaction can carry `recurringRule`. The rule is stored and shown only. No code creates future transactions from it.
- A transaction with `recurringRule` creates no subscription.

## AI and MCP tools

- `buildFinanceTools` is spread into `buildManagerTools`. The MCP server wraps `buildManagerTools`, so each finance tool reaches MCP.
- `logFinanceTransaction` logs one transaction. Its response includes `budgetSummary`. The `spent` value sums the category's expenses from the first day of the month onward.
- `manageSavingsGoal` runs the actions `create`, `contribute`, `update`, and `archive`. `contribute` adds to `current`. It also logs one `saving` transaction with category `Tiết kiệm`, unless `recordTransaction` is `false`.
- `manageRecurringExpense` runs the actions `create`, `update`, and `delete`. `delete` archives the Item.
- `manageInstallment` runs the actions `list`, `create`, `update`, `pay`, and `archive`. `list` returns only active installments.
- Lookup finds an Item by id, or by title. The title match is exact, case-insensitive, and trimmed.
- Subscriptions and installments match only active Items. Savings goals match any Item that is not archived.
- Two or more title matches throw an error. The error asks for an explicit id field.

## UI

- `FinanceRecurringCard` ("Chi phí định kỳ") creates, edits, and archives subscriptions. Each row shows "Kỳ tới" (next due date). The card total sums the monthly equivalents of its rows.
- `FinanceInstallmentsCard` ("Trả góp") creates, edits, pays, and archives installments.
- Pay shows the confirm action "Đã trả kỳ này" and the checkbox "Ghi vào chi tiêu". The checkbox is checked by default. A checked box also creates the expense transaction.
- `FinanceSavingsGoalsCard` shows a checkbox for recording a transaction. The checkbox is checked by default.
- `FinanceOverview` shows the "Cố định/tháng" tile from `totals.fixedMonthly`.
- The dashboard finance text appends ` · <amount> fixed/mo` using `fixedMonthly`.

## Invariants

- Commitments are finance Items. The decision record gives the reason.
- `0 <= paidCount <= months`, and `remainingCount` equals `months` minus `paidCount`.
- Archived Items do not appear in the summary or in lookups.
- Installment metadata has no `recurring` key.
- The summary lists subscriptions and installments for every month.
- `runScheduler` does not change installments.

## Related decisions

- `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`
