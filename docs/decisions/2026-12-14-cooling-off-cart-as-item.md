# Cooling-off cart is a finance Item

## Context

The owner parks an unplanned purchase for 24 or 48 hours. A parked purchase is not money spent. Every transaction reader would need a new filter for a transaction flag: the monthly summary, Safe-to-Spend, cron sums, stats, insights, `budgetSummary`, and find. Finance Items already skip unknown kinds in `classifyFinanceItems`. The scheduler selects only Items with a due date. This follows `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`.

## Decision

- A parked purchase is a finance Item with `metadata.kind` set to `cooling_off`, `commitment` set to `want`, and `dueDate` set to null.
- `coolingOffUntil` is stored in the Item metadata. No `FinanceTransaction.coolingOffUntil` column exists.
- Buying a parked item writes one expense and marks the Item `done` in one database transaction.

## Consequence

- Parked items change no totals and create no reminder.
- Trade-off: no column queries `coolingOffUntil`. The list filters the metadata in memory. This is acceptable for one owner with few rows.
