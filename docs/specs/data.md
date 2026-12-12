# Data

The data domain moves owner data in and out of the database. It covers three features: the CSV export, the full JSON backup with restore, and the dev reset. Read this page to find the entry points, the backup file format, and the table lists.

## Terms

- **Table**: a Prisma model that stores one kind of row.
- **User-data table**: a table that stores content the owner creates. The dev reset clears these tables.
- **Backup file**: the JSON file that `GET /api/backup` returns.
- **Section**: one array key in a backup file, for example `items`.
- **Version 1 file**: a backup file with `version: 1`. It holds seven sections. Earlier app versions wrote these files.
- **Version 2 file**: a backup file with `version: 2`. It holds sixteen sections.
- **Setting table**: a table that stores app settings. It holds the encrypted AI API key.
- **Cascade**: a database rule that deletes child rows when their parent row is deleted.

## Entry points

| Entry point                  | Code                              | Purpose                                                 |
| ---------------------------- | --------------------------------- | ------------------------------------------------------- |
| `GET /api/export`            | `src/routes/api/export.ts`        | Returns one CSV file for spreadsheets.                  |
| `GET /api/backup`            | `src/routes/api/backup.ts`        | Returns the full owner data as a version 2 backup file. |
| `POST /api/backup`           | `src/routes/api/backup.ts`        | Replaces owner data with the rows in a backup file.     |
| `POST /api/reset-db`         | `src/routes/api/reset-db.ts`      | Deletes user data in development.                       |
| Settings → Data & Backup     | `src/components/life-os/views/settings-view.tsx` | Starts the export, backup and restore actions. |

## Backup file format

The backup file is the complete copy of the owner data. CSV export does not replace it.

- `GET /api/backup` accepts a session or an API token. It returns 401 without either. Auth rules are in `docs/specs/auth.md`.
- The file has `version: 2` and `exportedAt`, an ISO time string.
- The file has sixteen sections. Each section maps to one table.
- Each row is a raw Prisma row with its `id`. Composite-key rows keep their key fields.
- Decimal values are strings. Json values are stored as JSON.
- Reason for raw rows: not stated in the code.

| Section            | Table              |
| ------------------ | ------------------ |
| `domains`          | `Domain`           |
| `projects`         | `Project`          |
| `items`            | `Item`             |
| `links`            | `Link`             |
| `tags`             | `Tag`              |
| `tagOnItems`       | `TagOnItem`        |
| `habitLogs`        | `HabitLog`         |
| `reviews`          | `Review`           |
| `reviewItems`      | `ReviewItem`       |
| `reminders`        | `Reminder`         |
| `financeAccounts`  | `FinanceAccount`   |
| `financeBudgets`   | `FinanceBudget`    |
| `financeTransactions` | `FinanceTransaction` |
| `userMemories`     | `UserMemory`       |
| `pendingActions`   | `PendingAction`    |
| `agentMessages`    | `AgentMessage`     |

### Excluded tables

The backup file never includes these tables. The file must not hold a password hash, a token, or an encrypted key.

| Table               | Reason                                                              |
| ------------------- | ------------------------------------------------------------------- |
| `User`              | Auth data.                                                          |
| `Setting`           | Holds the encrypted AI API key. Owner decision, 2026-12-13.         |
| `ApiToken`          | Auth secret.                                                        |
| `QrLoginToken`      | Auth data.                                                          |
| `CalendarSyncState` | Connected calendar integration state.                               |
| `NotificationLog`   | Cron idempotency log.                                               |

## Restore

`POST /api/backup` restores a backup file. The restore replaces owner data, so it can remove rows that the file does not hold.

1. The server validates the body with `backupPayloadSchema` in `src/lib/backup-schema.ts`. An invalid body returns 400 `Invalid backup file`.
2. The server runs every later step in one transaction.
3. The server deletes the rows of the core tables: `HabitLog`, `ReviewItem`, `Review`, `Link`, `TagOnItem`, `Tag`, `Item`, `Project` and `Domain`. Rows of `Reminder` go through the cascade from `Item`.
4. The server deletes the rows of a finance, memory, pending-action or agent table only when the file has its section. The order is `FinanceTransaction`, `FinanceAccount`, `FinanceBudget`, `UserMemory`, `PendingAction` and `AgentMessage`.
5. The server creates rows with one `createMany` call for each section in the file. Parent tables come first, then child tables.
6. The restore leaves the `Setting` table unchanged.
7. The restore ignores the `version` number. A version 1 file and a version 2 file use the same steps.

Create order for step 5: `domains`, `tags`, `projects`, `items`, `links`, `reviews`, `habitLogs`, `reminders`, `tagOnItems`, `reviewItems`, `financeAccounts`, `financeTransactions`, `financeBudgets`, `userMemories`, `pendingActions`, `agentMessages`.

- Reason for one transaction: the code comment states that the restore runs atomically.
- If any step fails, the transaction undoes every change. The server returns 500 `Restore failed: …`.

### Version 1 compatibility

A version 1 file holds only the seven original sections. The restore keeps the six new tables safe for this file type.

- A version 1 file does not delete or change `FinanceAccount`, `FinanceBudget`, `FinanceTransaction`, `UserMemory`, `PendingAction` or `AgentMessage` rows.
- The seven original sections always replace their tables, even when the file is version 1.
- A version 1 file does not contain `TagOnItem`, `ReviewItem` or `Reminder` sections. The restore empties these tables. Reason: the file holds no rows for them.

Trade-off: the "absent section leaves the table alone" rule applies only to the new tables. It does not apply to the seven original sections. This keeps version 1 restores on the old behavior.

## Dev reset

`POST /api/reset-db` deletes user data for development. It keeps the owner logged in and keeps integrations working.

1. The server checks the session or API token. It returns 401 without either.
2. When `NODE_ENV` is `production`, the server returns 403 `Database reset is disabled in production`. It deletes nothing. Reason: not stated in the code.
3. Otherwise, the server deletes all rows of 17 tables in one transaction, in this order: `HabitLog`, `Reminder`, `ReviewItem`, `Review`, `Link`, `TagOnItem`, `Tag`, `Item`, `Project`, `Domain`, `FinanceTransaction`, `FinanceAccount`, `FinanceBudget`, `UserMemory`, `PendingAction`, `AgentMessage` and `Setting`.
4. Child tables come before parent tables. `FinanceTransaction` comes before `FinanceAccount`.
5. If any delete fails, the transaction undoes every delete. The server returns 500 `Reset failed: …`.

The reset keeps these tables:

| Table               | Reason                                                  |
| ------------------- | ------------------------------------------------------- |
| `User`              | Keeps the owner logged in.                              |
| `ApiToken`          | Keeps API tokens working.                               |
| `CalendarSyncState` | Keeps the calendar connection working.                  |
| `QrLoginToken`      | Keeps QR login working.                                 |
| `NotificationLog`   | Cron idempotency log.                                   |

Invariant: the reset table list and the backup table list differ by exactly `Setting`. The reset clears `Setting`. The backup omits it. Reason for clearing `Setting`: not stated in the code.

The Settings page shows a "Reset database" button. Its confirmation dialog warns that the reset cannot be undone, and it advises a backup first.

## CSV export

`GET /api/export?type=` returns one CSV file for spreadsheets. The JSON backup stays the complete copy.

- The endpoint accepts a session or an API token. It returns 401 without either.
- The `type` value defaults to `finance`.
- An unknown `type` returns 400 `Unknown export type. Use finance, reviews, items, transactions, accounts, budgets, memories, or actions.`

| Type           | Rows                                                       | Order                                   | Limit        |
| -------------- | ---------------------------------------------------------- | --------------------------------------- | ------------ |
| `finance`      | Items of type `finance`.                                   | Due date, ascending.                    | None.        |
| `reviews`      | `Review` rows.                                             | Date, descending.                       | None.        |
| `items`        | `Item` rows.                                               | Created date, descending.               | Newest 1000. |
| `transactions` | `FinanceTransaction` rows with the account name.           | Occurred date, descending.              | None.        |
| `accounts`     | `FinanceAccount` rows.                                     | Name, ascending.                        | None.        |
| `budgets`      | `FinanceBudget` rows.                                      | Month, descending, then category.       | None.        |
| `memories`     | `UserMemory` rows.                                         | Category, then key, ascending.          | None.        |
| `actions`      | `PendingAction` summary columns. No `payload` or `channelRef`. | Created date, descending.          | None.        |

- The `actions` type omits the raw JSON fields. Reason: the JSON backup carries them.
- The response has `Content-Type: text/csv`.
- The response has `Content-Disposition: attachment; filename="lifeos-<type>-YYYY-MM-DD.csv"`. The date is the UTC date of the request.
- The first line holds the column headers. Rows end with a line feed.
- A field that holds a comma, a double quote or a line feed is wrapped in double quotes. Inner double quotes are doubled.
- A null field becomes an empty field.
- Decimal values use `toString()`. Reason: not stated in the code.

### Export buttons

- Insights shows four download buttons: Finances (`finance`), Transactions (`transactions`), Reviews (`reviews`) and All items (`items`).
- Each Insights button calls `downloadCSV` in `src/lib/hooks.ts`. The function sets an anchor to `/api/export?type=<type>` and clicks it.
- Settings → Data & Backup shows an "Export CSV" button. It opens `/api/export?type=items` in a new tab.

## Related decisions

- None yet.
