# Data

The data domain moves owner data in and out of the database. It covers three features: the CSV export, the full JSON backup with restore, and the dev reset. Read this page to find the entry points, the backup file format, and the table lists.

## Terms

- **Table**: a Prisma model that stores one kind of row.
- **User-data table**: a table that stores content the owner creates. The dev reset clears these tables.
- **Backup file**: the JSON file that `GET /api/backup` returns.
- **Section**: one array key in a backup file, for example `items`.
- **Absent section**: a backup file that does not have the section key.
- **Empty section**: a section whose value is an empty array `[]`.
- **Version 1 file**: a backup file with `version: 1`. It holds seven sections. Earlier app versions wrote these files.
- **Version 2 file**: a backup file with `version` 2 or higher. The current export writes eighteen sections.
- **Setting table**: a table that stores app settings. It holds the encrypted AI API key.
- **Cascade**: a database rule that deletes child rows when their parent row is deleted.

## Entry points

| Entry point              | Code                                             | Purpose                                                 |
| ------------------------ | ------------------------------------------------ | ------------------------------------------------------- |
| `GET /api/export`        | `src/routes/api/export.ts`                       | Returns one CSV file for spreadsheets.                  |
| `GET /api/backup`        | `src/routes/api/backup.ts`                       | Returns the full owner data as a version 2 backup file. |
| `POST /api/backup`       | `src/routes/api/backup.ts`                       | Replaces owner data with the rows in a backup file.     |
| `POST /api/reset-db`     | `src/routes/api/reset-db.ts`                     | Deletes user data in development.                       |
| Settings → Data & Backup | `src/components/life-os/views/settings-view.tsx` | Starts the export, backup and restore actions.          |

## Backup file format

The backup file is the complete copy of the owner data. CSV export does not replace it.

- `GET /api/backup` accepts a session or an API token. It returns 401 without either. Auth rules are in `docs/specs/auth.md`.
- The file has `version: 2` and `exportedAt`, an ISO time string.
- The file has eighteen sections. Each section maps to one table.
- Each row is a raw Prisma row with its `id`. Composite-key rows keep their key fields.
- Decimal values are strings. Json values are stored as JSON.
- Reason for raw rows: not stated in the code.

| Section               | Table                |
| --------------------- | -------------------- |
| `domains`             | `Domain`             |
| `projects`            | `Project`            |
| `items`               | `Item`               |
| `links`               | `Link`               |
| `tags`                | `Tag`                |
| `tagOnItems`          | `TagOnItem`          |
| `habitLogs`           | `HabitLog`           |
| `reviews`             | `Review`             |
| `reviewItems`         | `ReviewItem`         |
| `reminders`           | `Reminder`           |
| `financeAccounts`     | `FinanceAccount`     |
| `financeBudgets`      | `FinanceBudget`      |
| `financeTransactions` | `FinanceTransaction` |
| `userMemories`        | `UserMemory`         |
| `pendingActions`      | `PendingAction`      |
| `agentMessages`       | `AgentMessage`       |
| `checkIns`            | `CheckIn`            |
| `focusSessions`       | `FocusSession`       |

### Excluded tables

The backup file never includes these tables. The file must not hold a password hash, a token, or an encrypted key.

| Table               | Reason                                                      |
| ------------------- | ----------------------------------------------------------- |
| `User`              | Auth data.                                                  |
| `Setting`           | Holds the encrypted AI API key. Owner decision, 2026-12-13. |
| `ApiToken`          | Auth secret.                                                |
| `QrLoginToken`      | Auth data.                                                  |
| `CalendarSyncState` | Connected calendar integration state.                       |
| `NotificationLog`   | Cron idempotency log.                                       |
| `UsageEvent`        | Internal usage log for the metrics domain. See `docs/specs/metrics.md`. |

## Restore

`POST /api/backup` restores a backup file. The restore code is in `src/lib/services/backup-restore.ts`. A version 1 file and a version 2 file follow different rules.

### Steps for every file

1. The server checks the session or API token. It returns 401 without either.
2. The server validates the body with `backupPayloadSchema` in `src/lib/backup-schema.ts`. An invalid body returns 400 `Invalid backup file`.
3. The server runs every later step in one transaction. A failed step undoes every change.
4. The server returns 500 `Restore failed: …` for any error that is not a conflict.
5. The server returns 409 with the conflict message for a conflict. Conflicts are listed under version 2.
6. The restore never changes the `Setting` table.

- Reason for one transaction: the route code comment states that the restore runs atomically.

### Version 2 files

The restore gives each table one mode. The mode depends on which sections the file holds.

- **Replace**: the server deletes every row of the table. Then it creates the rows of the file. An empty section leaves the table empty.
- **Sync**: the server updates the rows whose `id` is in the file. It creates rows with new IDs. It deletes rows whose `id` is not in the file, unless a kept row references them.
- **Untouched**: the restore does not read or write the rows of the table.

| Section               | Table                | Mode                                                                                                                                                      |
| --------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `financeTransactions` | `FinanceTransaction` | Replace when present. Untouched when absent.                                                                                                              |
| `financeAccounts`     | `FinanceAccount`     | Replace when `financeTransactions` is also present. Sync when it is not. Untouched when absent.                                                           |
| `financeBudgets`      | `FinanceBudget`      | Replace when present. Untouched when absent.                                                                                                              |
| `userMemories`        | `UserMemory`         | Replace when present. Untouched when absent.                                                                                                              |
| `pendingActions`      | `PendingAction`      | Replace when present. Untouched when absent.                                                                                                              |
| `agentMessages`       | `AgentMessage`       | Replace when present. Untouched when absent.                                                                                                              |
| `checkIns`            | `CheckIn`            | Replace when present. Untouched when absent.                                                                                                              |
| `focusSessions`       | `FocusSession`       | Replace when present. Untouched when absent.                                                                                                              |
| `tagOnItems`          | `TagOnItem`          | Replace when present. Untouched when absent.                                                                                                              |
| `tags`                | `Tag`                | Replace when `tagOnItems` is also present. Sync when it is not. Untouched when absent.                                                                    |
| `reviewItems`         | `ReviewItem`         | Replace when present. Untouched when absent.                                                                                                              |
| `reviews`             | `Review`             | Replace when `reviewItems` is also present. Sync when it is not. Untouched when absent.                                                                   |
| `reminders`           | `Reminder`           | Replace when present. Untouched when absent.                                                                                                              |
| `habitLogs`           | `HabitLog`           | Replace when present. Untouched when absent.                                                                                                              |
| `links`               | `Link`               | Replace when present. Untouched when absent.                                                                                                              |
| `items`               | `Item`               | Replace when `links`, `tagOnItems`, `habitLogs`, `reviewItems` and `reminders` are all present. Sync when it is present otherwise. Untouched when absent. |
| `projects`            | `Project`            | Replace when `items` is replaced and `projects` is present. Sync when it is present otherwise. Untouched when absent.                                     |
| `domains`             | `Domain`             | Replace when `projects` and `items` are replaced and `domains` is present. Sync when it is present otherwise. Untouched when absent.                      |

- Reason for Untouched: not stated in the code.
- Reason for the conflict checks below: the code checks every conflict before any write, so no kept row loses its parent.

#### Order of writes

1. The server reads the Sync tables and checks each planned removal. It writes nothing in this step.
2. The server deletes the rows of each Replace table. Child tables come first, in this order: `FinanceTransaction`, `FinanceAccount`, `FinanceBudget`, `UserMemory`, `PendingAction`, `AgentMessage`, `CheckIn`, `FocusSession`, `HabitLog`, `Reminder`, `ReviewItem`, `Review`, `Link`, `TagOnItem`, `Tag`, `Item`, `Project` and `Domain`.
3. The server deletes the unreferenced removed rows of each Sync table. The order is `Item`, `Project`, `Domain`, `Tag`, `Review` and `FinanceAccount`.
4. The server updates the kept rows of each Sync table and creates the other rows. Parent tables come first: `Domain`, `Tag`, `Project`, `Item`, `Link`, `Review`, `HabitLog`, `Reminder`, `TagOnItem`, `ReviewItem`, `FinanceAccount`, `FinanceTransaction`, `FinanceBudget`, `UserMemory`, `PendingAction`, `AgentMessage`, `CheckIn` and `FocusSession`.
5. The server calls `createMany` only for a section with at least one row. An empty section writes nothing.

#### Conflicts (409)

A removed row returns 409 when a row that the restore keeps still references it. The message names the removed table and the kept table.

- A finance account that a finance transaction references. This check runs when `financeAccounts` is a Sync table.
- A tag that a `tagOnItems` row references. This check runs when `tags` is a Sync table.
- A review that a `reviewItems` row references. This check runs when `reviews` is a Sync table.
- An item that a `reminders`, `tagOnItems`, `reviewItems`, `links` or `habitLogs` row references. The check runs for each of these sections that the file omits.
- A project that an item references. This check runs when `items` is absent.
- A domain that a project or an item references. The check runs when `projects` or `items` is absent.

- A duplicate `id` in a Sync section returns 409 `Duplicate id "<id>" in <section>`.
- A duplicate `id` in a Replace section fails the insert and returns 500.

#### Field rules

- Each row needs the timestamp fields of its table. The schema requires `createdAt` for `Domain`, `Tag`, `Link`, `HabitLog`, `Reminder`, `AgentMessage` and `CheckIn`. It requires `createdAt` and `updatedAt` for `Project`, `Item`, `Review`, `FinanceAccount`, `FinanceBudget`, `FinanceTransaction`, `UserMemory` and `PendingAction`.
- Effect of the timestamp rule: the restore writes the file values, so two restores of one file write the same rows.
- A `FocusSession` row needs `startedAt` and an `endedAt` key. The `endedAt` value may be `null`. The table has no `createdAt`.
- Decimal fields accept a string or a number. The fields are `balance`, `limitAmount` and `amount`.
- `category` and `key` in `UserMemory` accept an empty string. The restore keeps the value as it is.
- Reason for empty strings: the memory tool can store an empty string, and `GET` returns that row.
- `payload` in `PendingAction` is required and may be `null`. A `null` payload is stored as JSON null.
- `channelRef` in `PendingAction` and `toolCalls` in `AgentMessage` are nullable. A `null` value is stored as SQL NULL.
- `HabitLog` rows carry `level`, which is `normal` or `minimum`. A row without `level` restores as `normal`.
  - Reason: the database default for `level` is `normal`. See `docs/specs/habits.md`, Two levels.

### Version 1 files

The restore uses the version 1 path only when `version` is 1. A version 1 file holds only the seven original sections. The version 1 path ignores any other key.

1. The server deletes every row of these tables, child tables first: `HabitLog`, `Reminder`, `ReviewItem`, `Review`, `Link`, `TagOnItem`, `Tag`, `Item`, `Project` and `Domain`.
2. The server creates the rows of each non-empty section. The order is `domains`, `tags`, `projects`, `items`, `links`, `reviews` and `habitLogs`.

- An absent version 1 section still empties its table. Step 1 runs for every table.
- A version 1 file never changes `FinanceAccount`, `FinanceBudget`, `FinanceTransaction`, `UserMemory`, `PendingAction`, `AgentMessage`, `CheckIn` or `FocusSession` rows.
- Reason for the version 1 path: the code comment states that it keeps v1 compatibility.
- Reason for emptying `Reminder`, `TagOnItem` and `ReviewItem`: the version 1 file holds no rows for these tables.

## Dev reset

`POST /api/reset-db` deletes user data for development. It keeps the owner logged in and keeps integrations working.

1. The server checks the session or API token. It returns 401 without either.
2. When `NODE_ENV` is `production`, the server returns 403 `Database reset is disabled in production`. It deletes nothing. Reason: not stated in the code.
3. Otherwise, the server deletes all rows of 19 tables in one transaction, in this order: `HabitLog`, `Reminder`, `ReviewItem`, `Review`, `Link`, `TagOnItem`, `Tag`, `Item`, `Project`, `Domain`, `FinanceTransaction`, `FinanceAccount`, `FinanceBudget`, `UserMemory`, `PendingAction`, `AgentMessage`, `CheckIn`, `FocusSession` and `Setting`.
4. Child tables come before parent tables. `FinanceTransaction` comes before `FinanceAccount`.
5. If any delete fails, the transaction undoes every delete. The server returns 500 `Reset failed: …`.

The reset keeps these tables:

| Table               | Reason                                 |
| ------------------- | -------------------------------------- |
| `User`              | Keeps the owner logged in.             |
| `ApiToken`          | Keeps API tokens working.              |
| `CalendarSyncState` | Keeps the calendar connection working. |
| `QrLoginToken`      | Keeps QR login working.                |
| `NotificationLog`   | Cron idempotency log.                  |
| `UsageEvent`        | Internal usage log, kept like `NotificationLog`. Reason not stated in the code. |

Invariant: the reset table list and the backup table list differ by exactly `Setting`. `UsageEvent` is in neither list. The reset clears `Setting`. The backup omits it. Reason for clearing `Setting`: not stated in the code.

The Settings page shows a "Reset database" button. Its confirmation dialog warns that the reset cannot be undone, and it advises a backup first.

## CSV export

`GET /api/export?type=` returns one CSV file for spreadsheets. The JSON backup stays the complete copy. CSV cannot restore data.

- The endpoint accepts a session or an API token. It returns 401 without either.
- The `type` value defaults to `finance`. An empty `type` also uses `finance`.
- An unknown `type` returns 400 `Unknown export type. Use finance, reviews, items, transactions, accounts, budgets, memories, or actions.`

| Type           | Rows                                                                     | Order                             | Limit        | Columns                                                                                  |
| -------------- | ------------------------------------------------------------------------ | --------------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| `finance`      | Items of type `finance`.                                                 | Due date, ascending.              | None.        | Title, Kind, Amount, Recurrence, Date, Status, Domain, Project                           |
| `reviews`      | `Review` rows.                                                           | Date, descending.                 | None.        | Type, Date, Mood, Energy, Wins, Challenges, Learnings, Gratitude, Priorities, Notes      |
| `items`        | `Item` rows.                                                             | Created date, descending.         | Newest 1000. | Type, Title, Status, Priority, Domain, Project, DueDate, CompletedDate, Content          |
| `transactions` | `FinanceTransaction` rows, with the account name.                        | Occurred date, descending.        | None.        | Date, Kind, Amount, Currency, Category, Note, Account, RecurringRule                     |
| `accounts`     | `FinanceAccount` rows.                                                   | Name, ascending.                  | None.        | Name, Type, Balance, Currency                                                            |
| `budgets`      | `FinanceBudget` rows.                                                    | Month, descending, then category. | None.        | Month, Category, Limit, Currency                                                         |
| `memories`     | `UserMemory` rows.                                                       | Category, then key, ascending.    | None.        | Category, Key, Value, Confidence, UpdatedAt                                              |
| `actions`      | `PendingAction` rows. The `payload` and `channelRef` fields are omitted. | Created date, descending.         | None.        | CreatedAt, Source, ActionType, Summary, Status, ExpiresAt, ResolvedAt, ResolvedBy, Error |

- The `actions` type omits the raw JSON fields. Reason: the JSON backup holds these fields.
- The `items` type holds the first 200 characters of `Content`. Line feeds in `Content` become spaces.
- The `reviews` type joins `Priorities` with `|`.
- The response has `Content-Type: text/csv`.
- The response has `Content-Disposition: attachment; filename="lifeos-<name>-YYYY-MM-DD.csv"`. The `<name>` is the type, except `finance`, which uses `finances`. The date is the UTC date of the request.
- The first line holds the column headers. Records are separated by line feeds. The last record has no trailing line feed. With no rows, the file holds only the header line.
- Date columns hold a UTC date in `YYYY-MM-DD` form. Timestamp columns hold an ISO 8601 string.
- A null field becomes an empty field.
- Decimal values use `toString()`. Reason: not stated in the code.

### Escaping

- **Legacy escaping** applies to `finance`, `reviews` and `items`. A field with a comma, a double quote or a line feed is wrapped in double quotes. Inner double quotes are doubled. Reason: not stated in the code.
- **Spreadsheet-safe escaping** applies to `transactions`, `accounts`, `budgets`, `memories` and `actions`. A field with a comma, a double quote, a line feed or a carriage return is wrapped in double quotes. Inner double quotes are doubled.
- A text field gets a leading single quote when its first character, after optional spaces, tabs, carriage returns or line feeds, is `=`, `+`, `-` or `@`. A text field that starts with a tab or a carriage return also gets the quote.
- Reason for the leading quote: a spreadsheet can read such text as a formula.
- A Decimal value that matches a plain decimal form, for example `-500` or `1500000.5`, stays a number with no quote.

### Export buttons

- Insights shows four download buttons: Finances (`finance`), Transactions (`transactions`), Reviews (`reviews`) and All items (`items`).
- Each Insights button shows its label. Its accessible name is `Export <label> CSV`.
- The other four types have no button. Call the endpoint directly.
- Each Insights button calls `downloadCSV` in `src/lib/hooks.ts`. The function creates a link to `/api/export?type=<type>` with the `download` attribute, clicks it, and removes it.
- Settings → Data & Backup shows an "Export CSV" button. It opens `/api/export?type=items` in a new tab.

## Related decisions

- `docs/decisions/2026-12-14-check-in-table-legacy-review-rows-kept.md`: the check-in has its own table, and old Review rows stay in place.
