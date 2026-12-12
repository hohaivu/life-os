# Documentation index

| Domain  | Spec file               | Key code paths                                                                                                                                                                                                                                                           | Summary                                                                      |
| ------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Finance | `docs/specs/finance.md` | `src/lib/services/finance.ts`, `src/lib/services/finance-installments.ts`, `src/lib/finance-commitments.ts`, `src/lib/ai/finance-tools.ts`, `src/lib/ai/finance-transaction-tools.ts`, `src/lib/ai/tools.ts`, `src/lib/ai/timezone.ts`, `src/lib/services/scheduler.ts`, `src/routes/api/finance/`, `src/routes/api/stats.ts`, `src/routes/api/insights.ts`, `src/routes/api/projects/$id.ts` | Monthly money summary, savings goals, fixed subscriptions, and installments. |
| Auth    | `docs/specs/auth.md`    | `src/routes/api/auth/register.ts`, `src/routes/api/auth/login.ts`, `src/lib/auth-middleware.ts`                                                                                                                                                                          | Owner-only registration and required login for the single-user app.          |

## Active decisions

- `docs/decisions/2026-12-12-finance-commitments-as-item-metadata.md`: subscriptions and installments are finance Item metadata, not Prisma tables.
- `docs/decisions/2026-12-12-legacy-recurring-backfill.md`: a one-time SQL migration backfills subscriptions from recurring expense transactions and keeps the transactions.
