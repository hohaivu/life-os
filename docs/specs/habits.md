# Habits

The Habits domain records daily habit completions and computes the 7-day consistency of each habit. A completion is one HabitLog row. The AI tools, the Web API, the Web client and the scheduler all use one day rule.

## Terms

- **HabitLog**: one stored completion row. It has an `itemId`, a `date`, a `value` and an optional `note`. The pair (`itemId`, `date`) is unique.
- **Day key**: a text date in the form `YYYY-MM-DD`.
- **Stored day**: the UTC midnight of a day key, in the form `YYYY-MM-DDT00:00:00.000Z`. The `date` column holds a stored day.
- **Effective timezone**: the IANA timezone that decides which calendar day is today for the user.
- **Anchor**: the object from `getLocalAnchorUtcDate`. It holds `todayKey`, `todayUtc` and `sevenDayWindowStartUtc`.
- **7-day window**: the seven stored days from today back to six days before today.
- **Consistency**: the percentage of days in the 7-day window that have at least one HabitLog row.

## Entry points

| Entry point | Code path | Use |
| --- | --- | --- |
| `GET /api/items/:id/habit-logs` | `src/routes/api/items/$id/habit-logs.ts` | Returns all HabitLog rows of an item. |
| `POST /api/items/:id/habit-logs` | `src/routes/api/items/$id/habit-logs.ts` | Toggles the HabitLog row for one day key. |
| `toggleHabit` tool | `src/lib/ai/tools.ts` | Toggles the HabitLog row for one day key. |
| `getTodayContext` tool | `src/lib/ai/tools.ts` | Returns today's tasks, time blocks, habits and finance summary. |
| `manageHabit` tool | `src/lib/ai/life-tools.ts` | Lists, creates, updates and archives habits. |
| `runScheduler` | `src/lib/services/scheduler.ts` | Stores the 7-day consistency of each habit. |
| `GET` and `PATCH /api/preferences` | `src/routes/api/preferences.ts` | Reads and saves the user preferences, including `timezone`. |
| Timezone helpers | `src/lib/ai/timezone.ts` | Defines the day rule. `src/lib/services/life.ts` re-exports three helpers. |

## Day rule

The day rule sets the stored day of every HabitLog row. The AI tools, the Web route, the Web client and the scheduler use the same helpers. The helpers live in `src/lib/ai/timezone.ts`.

1. A HabitLog `date` is the UTC midnight of the day key. `dateKeyToStoredDate` builds this value from `YYYY-MM-DD`.
   - Reason: `dateKeyToStoredDate` documentation states the value does not depend on the server process timezone.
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
- `PATCH` rejects a `timezone` that is longer than 100 characters or that `Intl.DateTimeFormat` rejects. The response is 400.
  - Reason: not stated in the code.
- An empty `aiApiKey` in `PATCH` keeps the saved key.
  - Reason: the code comment states the saved key stays when the body sends an empty string.

## Web habit log route

`POST /api/items/:id/habit-logs` toggles one HabitLog row.

1. The route requires a session or an API token. Otherwise it returns 401.
2. The body accepts an optional `date` in the form `YYYY-MM-DD`. A value that does not match returns 400.
3. The body accepts `value` as an integer from 0 to 10000. The default is 1.
4. The body accepts `note` as text of at most 500 characters.
5. Without `date`, the route uses today in the effective timezone of the caller.
6. The route returns 400 with `Invalid date` when the day key does not round-trip. For example, `2026-02-30` returns 400.
7. When a row exists for (`itemId`, `date`), the route deletes it and returns `{ logged: false }`.
8. When no row exists, the route creates one and returns `{ logged: true, log }`.
   - Reason: not stated in the code.

`GET /api/items/:id/habit-logs` returns every row of the item, newest first. It applies no date range.

## AI tools

### toggleHabit

- The tool accepts `itemId`, an optional `date`, a `value` from 1 to 10000 and an optional `note`.
- The tool uses today in the effective timezone when `date` is absent or does not match `YYYY-MM-DD`.
- The tool deletes the row when one exists in the stored day range. Otherwise it creates a row at the stored day.
- The tool returns `itemId`, `date`, `logged`, `value` and `consistency7d`. `value` is 0 when `logged` is false.
- Reason: the tool description states the toggle works without resetting streaks.

### getTodayContext

- The tool returns `today`, `timezone` and `month`. `today` is the day key in the effective timezone.
- Each entry of `activeTasks`, `todayTimeBlocks` and `overdueTasks` has `energy` as stored and `content` as text or null.
- Each habit has `id`, `title`, `doneToday` and `consistency7d`. The habit logs cover the 7-day window.
- `doneToday` is true when a row has the stored day key of today.
- The tool returns at most 20 habits.

### manageHabit

- The `list` action returns active habits. It returns archived habits when `includeArchived` is set.
- Each listed habit has `doneToday`, `consistency7d` and `recentLogs`. `recentLogs` holds rows from the 7-day window.
- The `create`, `update` and `archive` actions return habits without `doneToday` and `consistency7d`. These results load no HabitLog rows.

## 7-day consistency

`computeSevenDayConsistency(logDates, now)` returns a whole number from 0 to 100.

1. The function builds the seven day keys that end at the UTC date of `now`.
2. The function counts the distinct day keys of the logs that match those keys.
3. The result is the count divided by seven, multiplied by 100, rounded. The maximum is 100.

- The caller passes `now` as the stored day `todayUtc`.
- Reason: the code comment states the function matches the UTC midnight storage rule.
- The consistency score never resets a streak.
  - Reason: the code comment states the score is gentle and has no punitive streak reset.

## Scheduler habit section

`runScheduler(prisma, now, timezone)` stores the consistency of each active habit.

1. The scheduler builds the anchor from `now` and `timezone`.
2. The scheduler reads the habits with HabitLog rows from the 7-day window start.
3. The scheduler writes `consistency7d` to the item metadata only when the value changes.
4. The scheduler returns one result line for each habit, in the form `<title>: <n>% (7d)`.

- The default `timezone` is the effective timezone of the environment. It does not read saved preferences.
- The cron route (`src/routes/api/cron/$job.ts`) and `POST /api/scheduler` (`src/routes/api/scheduler.ts`) pass the saved timezone.
- The Web shell calls `POST /api/scheduler` when it mounts.
- Reason: not stated in the code.

## Settings timezone picker

The user chooses the timezone in Settings, in the Appearance and Notifications card.

- The Timezone Select sits next to the Currency Select.
- The Select lists `Intl.supportedValuesOf("timeZone")`. The list is empty when the runtime lacks this function.
- When the saved value is not in the list, the Select adds it at the start.
  - Reason: not stated in the code.
- On a change, the client saves `timezone` with `PATCH /api/preferences`.
- After a successful save, the client sets the store timezone and invalidates the `habitLogs`, `items`, `item` and `stats` queries.

### Timezone change scope

- A timezone change changes which day is today for new logs only.
- Existing rows keep their stored day key. Reads use `toStoredDateKey` and never the timezone.

## Store hydration

- The Zustand store field `timezone` starts with the browser timezone. If the browser gives no timezone, it starts with `UTC`.
- The shell (`src/components/life-os/shell.tsx`) loads `GET /api/preferences` on mount. When `timezone` is a non-empty string, the shell calls `setTimezone`.
- The Settings view also calls `setTimezone` after it loads the preferences.

## Web client day keys

| Surface | Code path | Day key |
| --- | --- | --- |
| Dashboard habit row | `src/components/life-os/views/dashboard-view.tsx` | `formatDateKeyInTimezone(today, timezone)` |
| Item detail habit section | `src/components/life-os/item-detail-sheet.tsx` | `formatDateKeyInTimezone(new Date(), timezone)` |
| Focus timer habit toggle | `src/components/life-os/shell.tsx` | `formatDateKeyInTimezone(new Date(), timezone)` |

- The client sends the day key as `date` in the toggle request.
- A log row matches a day when `toStoredDateKey(log.date)` equals the day key.

## Tests

- `src/__tests__/habit-logs-route.test.ts` covers the Web route, the day rule and the preferences route.
- `src/__tests__/scheduler.test.ts` covers the scheduler anchor for two timezones.
- `src/__tests__/mcp-server.test.ts` covers the habit tools.

## Related decisions

- `docs/decisions/2026-12-13-habit-day-utc-midnight-key.md`: the stored day uses UTC midnight of the local day key.

## Open questions

- `src/lib/ai/timezone.ts:13-14`: a saved timezone that is invalid falls back to `Asia/Ho_Chi_Minh`. It skips the `USER_TIMEZONE` value. The skip looks wrong because the environment value is the next candidate in the documented order.
- `src/lib/ai/tools.ts:376-379`: `toggleHabit` uses today for a `date` that does not match the format. It returns no error. The Web route returns 400 for the same input.
- `src/lib/ai/tools.ts:383-388` and `src/routes/api/items/$id/habit-logs.ts:51-53`: the AI tool matches any row in the stored day range. The Web route matches the exact stored day. A row at a non-midnight time in the same UTC day makes the Web route create a second row for that key.
- `src/lib/services/life.ts:496-506`: `serializeHabit` uses the instant `now` as the anchor when `habitLogs` is set and `timezone` is absent. No caller in this code passes that combination.
- `src/store/life-os.ts:146`: until the shell loads preferences, the store uses the browser timezone. A key sent in that window uses the browser timezone.
- `src/routes/api/items/$id/habit-logs.ts:34-61` and `src/lib/ai/tools.ts:375-399`: neither path checks that the item has type `habit`. A HabitLog row can attach to any item.
- `src/lib/validators.ts:369-375`: the Web route accepts `value` 0. The AI tool requires `value` of at least 1. Reason: not stated in the code.
- Finance: `docs/specs/finance.md` states the month uses `USER_TIMEZONE`, which falls back to `UTC`. Habits use the effective timezone. The app has two rules for today. This domain does not change the finance rule.
- Legacy rows: Web rows written before the rule hold the server-local midnight. A server east of UTC shows those rows one day early. No migration exists.
