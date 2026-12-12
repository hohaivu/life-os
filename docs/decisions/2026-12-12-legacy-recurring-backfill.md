# Legacy recurring transactions backfill

## Context

PR #12 (`cfb68a8`) moved subscriptions to finance Items. The PR added no backfill. Recurring expense transactions written before PR #12 never became subscriptions. The summary showed `subscriptions: []` and `fixedMonthly: 0`.

## Decision

A one-time SQL migration, `20261212000000_backfill_legacy_recurring_subscriptions`, creates one subscription Item for each recurring expense title. Eligible rows are the rows that exist when the migration runs, whatever their creation date. Titles compare after trimming and lowercasing. The migration keeps every transaction row unchanged.

## Consequence

- The owner sees both the historical dated expense and the backfilled subscription for the same title.
- Extra transaction rows can be removed with `manageFinanceTransaction`.
- No TypeScript backfill runner or admin endpoint is added.
