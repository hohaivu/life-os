# Fund carry-over is copied at month start

## Context

A flexible or seasonal fund keeps its unspent balance for the next month. The carry-over could be computed on read or stored. The morning cron job runs `runScheduler` once a day.

## Decision

- `rollOverFinanceFunds` copies each fund of the previous month into the current month. It runs inside `runScheduler`.
- The copied row stores `carryoverAmount` as the source `remaining`. The value is `limitAmount` plus its carry-over minus `spent`, and it may be negative.
- The copy uses `skipDuplicates`, so it never overwrites a row. The source fund gets `rolledOver` in the same transaction.

## Consequence

- A stored value is simple to read and edit. This is chosen over computing the carry-over on read.
- A current-month row that already exists keeps its own values.
- Negative balances carry. An overspent fund shows the overspend in the next month.
- A deleted fund does not return, because its source fund stays marked as rolled over.
- One failing carry-over fails the batch for every fund of that month. See `docs/specs/finance.md`, Funds.
