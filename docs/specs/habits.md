# Habits

The Habits domain records daily habit completions and computes the 7-day consistency of each habit. A completion is one HabitLog row. The AI tools, the Web API, the Web client, the cron jobs and the scheduler use one day rule.

## Terms

- **HabitLog**: one stored completion row. It has an `itemId`, a `date`, a `value` and an optional `note`. The pair (`itemId`, `date`) is unique.
- **Day key**: a text date in the form `YYYY-MM-DD`.
- **Stored day**: the UTC midnight of a day key, in the form `YYYY-MM-DDT00:00:00.000Z`. The `date` column holds a stored day.
- **Effective timezone**: the IANA timezone that decides which calendar day is today for the user.
- **Anchor**: the object from `getLocalAnchorUtcDate`. It holds `todayKey`, `todayUtc` and `sevenDayWindowStartUtc`.
- **7-day window**: the seven stored days from today back to six days before today. The score counts only these days.
- **Fetch window**: the rows on or after `sevenDayWindowStartUtc`. Queries apply only this start bound, so a fetch can return rows after today.
- **Consistency**: the percentage of days in the 7-day window that have at least one HabitLog row.
- **Level**: the kind of one completion. The value is `normal` or `minimum`. Each HabitLog row has one level.
- **Minimum version**: the smallest version of a habit. It is set with `metadata.minLabel`.
- **Momentum**: the state of each of the seven days of the 7-day window, shown as `normal`, `minimum` or `null`.

## Entry points

| Entry point                            | Code path                                | Use                                                                                                  |
| -------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET /api/items/:id/habit-logs`        | `src/routes/api/items/$id/habit-logs.ts` | Returns all HabitLog rows of an item.                                                                |
| `POST /api/items/:id/habit-logs`       | `src/routes/api/items/$id/habit-logs.ts` | Toggles the HabitLog rows for one day key.                                                           |
| `toggleHabit` tool                     | `src/lib/ai/tools.ts`                    | Toggles the HabitLog rows for one day key.                                                           |
| `getTodayContext` tool                 | `src/lib/ai/tools.ts`                    | Returns today's tasks, time blocks, habits and finance summary.                                      |
| `manageHabit` tool                     | `src/lib/ai/life-tools.ts`               | Lists, creates, updates and archives habits.                                                         |
| `runScheduler`                         | `src/lib/services/scheduler.ts`          | Stores the 7-day consistency of each habit.                                                          |
| Morning and evening Slack habit checks | `src/routes/api/cron/$job.ts`            | Marks the habits done today and lists the habits left today.                                         |
| `GET` and `PATCH /api/preferences`     | `src/routes/api/preferences.ts`          | Reads and saves the user preferences, including `timezone`.                                          |
| Toggle helper                          | `src/lib/services/life.ts`               | `toggleHabitLogForDayKey` toggles the rows for one day key. The Web route and `toggleHabit` call it. |
| Log-only helper                        | `src/lib/services/life.ts`               | `logHabitForDayKey` logs one day only when that day has no log. `logFrictionless` calls it.          |
| Timezone helpers                       | `src/lib/ai/timezone.ts`                 | Defines the day rule. `src/lib/services/life.ts` re-exports three helpers.                           |

## Day rule

The day rule sets the stored day of every HabitLog row. The AI tools, the Web route, the Web client, the cron jobs and the scheduler use the same helpers. The helpers live in `src/lib/ai/timezone.ts`.

1. A HabitLog `date` is the UTC midnight of the day key. `dateKeyToStoredDate` builds this value from `YYYY-MM-DD`.
   - Reason: the `dateKeyToStoredDate` comment states the value does not depend on the server process timezone.
2. Today is the calendar day in the effective timezone. `formatDateKeyInTimezone` returns that day key.
   - Reason: not stated in the code.
3. `getLocalAnchorUtcDate(now, timezone)` returns the anchor for an instant.
   - Reason: the code comment states the anchor aligns HabitLog queries and 7-day windows with stored UTC day keys.
4. `toStoredDateKey` reads a stored row back to its day key from the UTC date part.
   - Reason: the code comment states the key is read without timezone shifting.
5. Readers never format a stored row with a local timezone.
   - Reason: not stated in the code. Rule 4 is the reading method.

### Effective timezone

`getEffectiveTimezone(preferred)` resolves the timezone in this order:

1. The saved `timezone` in preferences.
2. The environment variable `USER_TIMEZONE`.
3. `Asia/Ho_Chi_Minh`.

- A candidate that `isValidIanaTimezone` rejects falls back to `Asia/Ho_Chi_Minh`.
  - Reason: not stated in the code.

### Preferences

- `GET /api/preferences` returns `timezone` as the effective timezone. It never returns `aiApiKey`. It returns `hasApiKey` instead.
  - Reason: not stated in the code.
- `PATCH /api/preferences` merges the body into the saved preferences.
  - Reason: not stated in the code.
- `PATCH` rejects a `timezone` that is longer than 100 characters or that `isValidIanaTimezone` rejects. The response is 400, and no preference is written.
  - Reason: the validator is named for IANA names. Its pattern keeps fixed offsets such as `+05:30` out of the saved zone.
- An empty `aiApiKey` in `PATCH` keeps the saved key.
  - Reason: the code comment states the saved key stays when the body sends an empty string.

## Web habit log route

`POST /api/items/:id/habit-logs` toggles the HabitLog rows of one day key.

1. The route requires a session or an API token. Otherwise it returns 401.
2. The body accepts an optional `date` in the form `YYYY-MM-DD`. A value that does not match returns 400.
3. The body accepts `value` as an integer from 0 to 10000. The default is 1.
4. The body accepts `note` as text of at most 500 characters.
5. The body accepts `level` as `normal` or `minimum`. The default is `normal`.
6. Without `date`, the route uses today in the effective timezone from the saved preferences of the caller.
7. The route returns 400 with `Invalid date` when the day key does not round-trip. For example, `2026-02-30` returns 400.
   - Reason: the stored day must read back as the same key.
8. The route applies the rules in Toggle rules. It returns `logged`, `level` and `log` as the rules state.
   - Reason: the route and the `toggleHabit` tool share `toggleHabitLogForDayKey`.

The stored day range is `[dayUtc, dayUtc + 24 hours)`. A row at any UTC time in that range counts as a match.

`GET /api/items/:id/habit-logs` returns every row of the item, newest first. It applies no date range and does not rewrite stored rows.

- Reason: not stated in the code.

## Two levels

A habit can have a minimum version. The minimum version is the smallest form of the habit that the owner can do on a hard day.

- A habit can have `metadata.minLabel`. It is optional and has at most 120 characters.
- Each HabitLog row stores `level`: `normal` or `minimum`. The database default is `normal`.
  - The code is `prisma/schema.prisma` (`HabitLog.level`) and `src/lib/services/life.ts` (`buildHabitMetadata`, `serializeHabit`).
  - Reason: report §4.4 says a minimum version still counts, so the owner keeps going on hard days.

## Toggle rules

`toggleHabitLogForDayKey` in `src/lib/services/life.ts` takes a `level`. The default is `normal`. The Web route and the `toggleHabit` tool both call it.

1. When no log exists that day, the helper creates one with the level. The result is `logged: true` and the level.
2. When a log with the same level exists, the helper removes that day's logs. The result is `logged: false` and `level: null`.
   - Reason: the `toggleHabitLogForDayKey` comment states legacy non-midnight or duplicated rows are cleared on uncheck.
3. When only logs with the other level exist, the helper changes their level. It keeps `value` and `note`. The result is `logged: true` and the new level.

## AI tools

### toggleHabit

- The tool accepts `itemId`, an optional `date`, a `value` from 1 to 10000, an optional `note` and an optional `level`.
- The tool uses today in the effective timezone when `date` is absent or does not match `YYYY-MM-DD`.
- The tool calls `toggleHabitLogForDayKey` and follows the Toggle rules. The Web route uses the same rules.
  - Reason: the `toggleHabitLogForDayKey` comment states the Web route and the AI tool share one rule.
- The tool description says a minimum day counts fully toward momentum. It says a minimum day is never a miss.
- The tool returns `itemId`, `date`, `logged`, `level`, `value` and `consistency7d`. `value` is 0 when `logged` is false. `level` is null when `logged` is false.
  - Reason: not stated in the code.

### logHabitForDayKey

- `logHabitForDayKey` (`src/lib/services/life.ts`) takes `itemId`, `dateKey`, and an optional `value`. The `value` defaults to 1.
- It creates one HabitLog at the stored day when that day has no row.
- When the day already has a row, it writes nothing and returns `alreadyLogged: true`.
  - Reason: a repeated call must not add a second log for one day.
- It never deletes a row. The toggle helper does delete rows on uncheck.
- `logFrictionless` calls it for each habit that its call resolves.
- It uses the same stored-day range as the toggle helper, so both read one day the same way.

### getTodayContext

- The tool returns `today`, `timezone` and `month`. `today` is the day key in the effective timezone.
  - Reason: not stated in the code.
- Each entry of `activeTasks`, `todayTimeBlocks` and `overdueTasks` has `energy` and `content`.
  - `energy` is the stored integer. The value 0 means none, 1 low, 2 medium and 3 high.
  - `content` is the stored Markdown body, or null when the item has no body.
  - Reason: the Prisma schema comments state the energy scale and the Markdown body.
- Each habit has `id`, `title`, `doneToday` and `consistency7d`.
- The habit query fetches the rows of the fetch window. The result can hold a row after today.
  - Reason: not stated in the code.
- `doneToday` is true when a row has the stored day key of today.
  - Reason: the `toStoredDateKey` comment states the key is read without timezone shifting.
- `consistency7d` counts only the seven days that end today.
  - Reason: see 7-day consistency.
- The tool returns at most 20 habits.
  - Reason: not stated in the code.

### manageHabit

- The `list` action returns active habits. With `includeArchived`, it returns habits of every status.
  - Reason: not stated in the code.
- The `list` action returns at most `limit` habits. The default is 30.
  - Reason: not stated in the code.
- Each listed habit has `doneToday`, `consistency7d` and `recentLogs`. `recentLogs` holds the rows of the fetch window, so it can include a row after today.
  - Reason: the list query applies only a start bound.
- `consistency7d` counts only the seven days that end today.
  - Reason: see 7-day consistency.
- The `create` and `update` actions return a habit without `doneToday`, `consistency7d` and `recentLogs`. The `archive` action returns the habit id and title only.
  - Reason: these actions do not pass HabitLog rows or a timezone to `serializeHabit`.

## Practice line

`logPractice` in `src/lib/ai/practice-tools.ts` (`buildPracticeTools`) saves one line for a practised habit. A practised habit is an active habit that the owner practises, such as "Luyện nghe tiếng Anh".

- With a line, the tool saves it in the `note` of today's HabitLog. It follows the habit day rule.
- When no log exists today, the tool creates one with value 1. Otherwise it appends the line with " · ". The note is at most 500 characters.
- Saving a line also marks the habit done today.
- Without a line, the tool returns the practice loop and writes nothing. It always returns the last 3 noted lines.
- Invariant: the tool never counts missed sessions.
  - Reason: report §6.4 asks for one skill at a time, a deliberate-practice loop and one line per session.
- Known limit: unchecking today on the web removes that day's note.

## 7-day consistency

`computeSevenDayConsistency(logDates, now)` returns a whole number from 0 to 100.

1. The function builds the seven day keys that end at the UTC date of `now`.
2. The function counts the distinct day keys of the logs that match those keys.
3. The result is the count divided by seven, multiplied by 100, rounded. The maximum is 100.

- The caller passes `now` as the stored day `todayUtc`.
  - Reason: the code comment states the function matches the UTC midnight storage rule.
- There is no streak. The score does not reset.
  - Reason: the code comment states the score is gentle and has no punitive streak reset.
- The score counts a log of any level.
  - Reason: a minimum day still counts. See Two levels.

## 7-day momentum

`computeHabitMomentum(logs, todayKey)` in `src/lib/habit-momentum.ts` returns the momentum of one habit. It uses the owner's local day keys.

- The result has exactly 7 entries, oldest first. Index 6 is today. Index 0 is six days before today.
- Each entry is `normal`, `minimum` or `null` when the day has no log.
- A day with both levels shows `normal`. Any level other than `minimum` counts as `normal`.
- Logs outside the 7 days do not count. The order of the logs does not change the result.
- `serializeHabit` returns `momentum7d` when it gets logs and a timezone.
- `/api/stats` returns `habitStats[].momentum7d` for the last 7 local days, including today. It replaces `doneThisWeek`, which counted from server-local Sunday.
  - Reason: see `docs/decisions/2026-12-14-habit-momentum-replaces-streak.md`.

### Streak removed

- No code reads or writes `metadata.streak`.
- Stored legacy `streak` keys stay in the database and are ignored.
- There is no backfill. Old streak values do not move into momentum.

## Scheduler habit section

`runScheduler(prisma, now, timezone)` stores the consistency of each active habit.

1. The scheduler builds the anchor from `now` and `timezone`.
2. The scheduler fetches the HabitLog rows of the fetch window for each active habit.
3. The scheduler writes `consistency7d` to the item metadata only when the value changes.
4. The scheduler returns one result line for each habit, in the form `<title>: <n>% (7d)`.

- The default `timezone` is the effective timezone of the environment. It does not read saved preferences.
  - Reason: not stated in the code.
- The cron route (`src/routes/api/cron/$job.ts`) and `POST /api/scheduler` (`src/routes/api/scheduler.ts`) pass the saved timezone.
  - Reason: not stated in the code.
- The Web shell calls `POST /api/scheduler` when it mounts.
  - Reason: not stated in the code.

## Cron habit checks

The morning and evening Slack jobs in `src/routes/api/cron/$job.ts` read the habit rows with the stored day rule.

1. The morning briefing marks a habit done when a row has the stored day key of today.
2. The evening summary lists a habit as left when no row has the stored day key of today.

- The jobs use today in the saved effective timezone.
  - Reason: not stated in the code.
- The comparison uses `toStoredDateKey`, which reads the UTC date part.
  - Reason: the `toStoredDateKey` comment states the key is read without timezone shifting.

## Settings timezone picker

The user chooses the timezone in Settings, in the Appearance and Notifications card.

- The Timezone Select sits next to the Currency Select.
- The Select shows the saved timezone. Until preferences load, it shows the store timezone.
- The Select lists `Intl.supportedValuesOf("timeZone")`. The list is empty when the runtime lacks this function.
  - Reason: not stated in the code.
- When the saved value is not in the list, the Select adds it at the start.
  - Reason: not stated in the code.
- On a change, the client saves `timezone` with `PATCH /api/preferences`.
  - Reason: the no-date toggle, the cron jobs and the scheduler read the saved zone, so the saved zone must hold the choice.
- After a successful save, the client sets the store timezone and invalidates the `habitLogs`, `items`, `item` and `stats` queries.
  - Reason: each day indicator depends on the zone, so cached results can show the old day.

### Timezone change scope

- A timezone change changes which day is today for new logs only.
  - Reason: not stated in the code.
- Existing rows keep their stored day key. Reads use `toStoredDateKey` and never the timezone.
  - Reason: the `toStoredDateKey` comment states the key is read without timezone shifting.

## Store hydration

- The Zustand store field `timezone` starts with the browser timezone. If the browser gives no timezone, it starts with `UTC`.
  - Reason: not stated in the code.
- The shell (`src/components/life-os/shell.tsx`) loads `GET /api/preferences` on mount. It calls `applyHydratedPreferences`.
- `applyHydratedPreferences` sets the store timezone when the saved value is a non-empty string that differs from the store. It invalidates the habit day queries when the value changes.
  - Reason: the day key depends on the zone, so cached indicators need a refresh.
- The Settings view calls `applyHydratedPreferences` after it loads the preferences.
  - Reason: the same as the rule above. The Settings view can change the zone before the shell hydrates.
- The shell refreshes the habit day queries when the local day changes in the effective timezone (`subscribeTodayKey`).
  - Reason: the shell comment states the refresh runs at the day rollover.
- The Dashboard and the item detail sheet read their day key with `useTodayKey`. The hook updates the key at the day rollover.
  - Reason: the same as the rollover rule above.

## Web client day keys

| Surface                      | Code path                                         | Day key for the indicator | Toggle request      |
| ---------------------------- | ------------------------------------------------- | ------------------------- | ------------------- |
| Dashboard habit row          | `src/components/life-os/views/dashboard-view.tsx` | `useTodayKey(timezone)`   | `{ id }`, no `date` |
| Item detail habit section    | `src/components/life-os/item-detail-sheet.tsx`    | `useTodayKey(timezone)`   | `{ id }`, no `date` |
| Focus timer habit completion | `src/components/life-os/shell.tsx`                | Not shown                 | `{ id }`, no `date` |

- A today action omits `date`. The server chooses today in the saved effective timezone when it handles the request.
  - Reason: the client can hold the browser timezone before preferences load, and it can hold an old day after midnight. The server reads the saved zone.
- A log row matches a day when `toStoredDateKey(log.date)` equals the day key.
  - Reason: the `toStoredDateKey` comment states the key is read without timezone shifting.

## Tests

- `src/__tests__/habit-logs-route.test.ts` covers the Web route, the day rule, the legacy toggles and the preferences route.
- `src/__tests__/cron-route.test.ts` covers the morning and evening Slack habit checks for a timezone west of UTC.
- `src/__tests__/habit-today-client.test.ts` covers the client toggle, hydration and rollover helpers.
- `src/__tests__/scheduler.test.ts` covers the scheduler anchor for two timezones.
- `src/__tests__/mcp-server.test.ts` covers the habit tools.

## Related decisions

- `docs/decisions/2026-12-13-habit-day-utc-midnight-key.md`: the stored day uses UTC midnight of the local day key.
- `docs/decisions/2026-12-14-habit-momentum-replaces-streak.md`: a rolling 7-day momentum replaces the streak, with no backfill.

## Open questions

- `src/lib/ai/timezone.ts:17-18`: a saved timezone that is invalid falls back to `Asia/Ho_Chi_Minh`. It skips the `USER_TIMEZONE` value. The skip looks wrong because the environment value is the next candidate in the documented order.
- `src/lib/ai/tools.ts:379`: `toggleHabit` uses today for a `date` that does not match the format. It returns no error. The Web route returns 400 for the same input.
- `src/lib/services/life.ts`, `serializeHabit`: the function uses the instant `now` as the anchor when `habitLogs` is set and `timezone` is absent. No caller in this code passes that combination.
- `src/store/life-os.ts:146`: until the shell loads preferences, the store uses the browser timezone. The Dashboard and the item detail sheet show that day until then. Toggle requests omit `date`, so the server still chooses the day.
- `src/routes/api/cron/$job.ts:310-313`: the weekly Slack habit consistency passes the instant `now` and reads a rolling range. It does not use the anchor or the fetch window of this domain. The day rule does not cover it.
- `src/routes/api/items/$id/habit-logs.ts:31-59` and `src/lib/ai/tools.ts:375-398`: neither path checks that the item has type `habit`. A HabitLog row can attach to any item.
- `src/lib/validators.ts:370-376`: the Web route accepts `value` 0. The AI tool requires `value` of at least 1. Reason: not stated in the code.
- Finance: `docs/specs/finance.md` states the month uses `USER_TIMEZONE`, which falls back to `UTC`. Habits use the effective timezone. The app has two rules for today. This domain does not change the finance rule.
- Legacy rows: Web rows written before the rule hold the server-local midnight. A server east of UTC shows those rows one day early. No migration exists.
