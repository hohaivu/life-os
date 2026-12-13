# Focus

The focus domain runs the Focus timer and stores each completed focus session on the server. Read this page to find the timer states, the completion rules, the stored fields and the reason for each rule.

## Terms

- **Focus session**: a completed focus or custom timer run. The server stores each one as a `FocusSession` row.
- **Break**: a short or long break run. Breaks store nothing.
- **Mode**: the timer type. The modes are `focus`, `short`, `long` and `custom`.
- **Preset**: the default length of a mode. `FOCUS_PRESETS` in `src/store/life-os.ts` holds the presets.
- **Day totals**: the session count and the focus minutes of one local day. The owner timezone defines the local day.
- **Query cache**: the copy of server data that the browser keeps. The day totals live in the query cache.

## Entry points

| Entry point                | Code                                                                 | Purpose                                                          |
| -------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Focus view                 | `src/components/life-os/views/focus-view.tsx` (`FocusView`)          | Shows the timer, today's totals and the task and habit picker.   |
| Timer runner               | `src/components/life-os/focus-timer-runner.tsx` (`FocusTimerRunner`) | Ticks the timer and handles completion. The app shell mounts it. |
| `GET /api/focus-sessions`  | `src/routes/api/focus-sessions.ts`                                   | Returns today's day totals.                                      |
| `POST /api/focus-sessions` | `src/routes/api/focus-sessions.ts`                                   | Stores one completed session and returns today's day totals.     |

## Timer state

- The timer state lives in the browser store as `FocusTimerState` in `src/store/life-os.ts`.
- The timer state is not kept across reloads. Reason: not stated in the code.
- The mode starts as `focus`, which runs for 25 minutes.
- The presets are: Deep Focus 25 minutes, Short Break 5 minutes, Long Break 15 minutes and Custom 20 minutes.
- A custom length accepts whole minutes from 1 to 180. The Focus view clamps the input to this range.
- The server rejects a custom length outside this range. The range matches the clamp.
- The timer shows `in progress` while it runs, `complete` at zero and `ready` in other cases.
- Changing the mode, or pressing Skip, stops the timer and loads the length of the chosen mode. Reason: not stated in the code.
- Reset stops the timer and restores the full length of the current mode. Reason: not stated in the code.
- The runner ticks once per second while the timer runs.
- Reason for a global tick: the code comment states that the timer keeps running when the owner changes view.

## Completion

When a focus or custom run completes, the runner:

1. Stops the timer and plays the chime when sound is on.
2. Computes the minutes as the run length, rounded to whole minutes.
3. Sends one POST with the selected item id, or `null`, and the minutes.
4. Toggles the selected habit for today, when a habit is selected. It then shows a toast.
5. Waits until the POST settles and 800 ms pass.
6. Chooses the break. A long break follows every fourth session of the day. Otherwise the break is short.
7. Selects the break mode. The break is ready, but it stays paused until the owner starts it.

When a break run completes, the runner:

1. Stops the timer and plays the chime when sound is on.
2. Shows the toast `Break over — back to focus!`.
3. After 800 ms, selects a focus run. The run stays paused until the owner starts it. It sends no POST.

### Session count for the break

- The break uses the `sessions` value in the POST response when the POST succeeds.
  - Reason: the code comment states that the server count includes other tabs and devices. The cache is only a fallback.
- A successful POST writes its response to the query cache in `useRecordFocusSession`. The runner does not write the cache itself.
- A failed POST uses the cached count plus one. Without a cached count, the count is one.
  - Reason: not stated in the code.
- A failed POST also invalidates the totals query, so the Focus view reads the server again.
- A failed POST shows the toast `Focus session not confirmed`. The toast tells the owner to reconnect and check Today's totals on Focus.
  - Reason: a request can fail after the server stores the row, so the owner must check the totals.

### Rules

- Each completed focus or custom run sends exactly one POST.
  - Reason: each POST stores one row.
- Breaks, resets, skips and mode switches send no POST.
  - Reason: not stated in the code. The table stores completed focus sessions.
- A failed POST does not stop the mode switch.
  - Reason: not stated in the code. The failure path returns a fallback count, so the wait still ends.
- The mode switch is skipped when the owner changes the timer during the wait.
  - Reason: the code comment states that the runner leaves the timer alone when the owner moves on during the save.
- The long break follows every fourth session of the day.
  - Reason: not stated in the code.

## Stored sessions

`FocusSession` is in `prisma/schema.prisma`. It has these fields:

| Field             | Rule                                                             |
| ----------------- | ---------------------------------------------------------------- |
| `id`              | Generated by `cuid()`.                                           |
| `itemId`          | The selected task or habit id, or `null`. It has no foreign key. |
| `durationMinutes` | The planned length in whole minutes.                             |
| `startedAt`       | The server time at `endedAt` minus `durationMinutes`.            |
| `endedAt`         | The server time when the POST arrives.                           |
| `parkNote`        | Optional text. Nothing writes it yet.                            |

- `recordFocusSession` in `src/lib/services/focus-sessions.ts` writes the row.
- The insert and the day totals read run in one transaction.
  - Reason: the code comment states that a failed read rolls back the insert, so a retry cannot store the same completion twice.
- Paused time is not counted in `startedAt`. Reason: the code keeps no real start time. The code comment names this shortcut.
- A deleted item leaves its id in `itemId`. Reason: not stated in the code.
- The POST body needs `durationMinutes`, an integer from 1 to 180.
- The POST body accepts `itemId` as a non-empty string, `null` or an absent key.
- An invalid body returns 400 and writes no row.
  - Reason: not stated in the code. The 180 limit matches the custom length limit.

## Day totals

- `GET` returns `{ sessions, minutes }` for the owner local day. `getTodayFocusStats` computes them.
- `POST` stores the row and returns the same totals. Both steps run in one transaction.
- A row counts for the local day that holds its `startedAt`. The day includes its first moment and excludes the next local midnight.
- With no rows, both values are zero.
- The Focus view shows `–` for both values while the first response is pending. It also shows `–` after a failed read.
  - Reason: a pending or failed read does not confirm zero sessions.
- After a failed read, the Focus view shows a Retry control for the totals. The timer stays usable.
- The runner also observes the totals. Reason: the code comment states that the long-break count survives when the owner leaves the Focus view.
- A successful POST replaces the cached totals with the response.
- The day change refreshes the cached totals. The shell calls `invalidateDayQueries` for each local day change.

## Sound

- The sound choice is stored in the browser as `lifeos-focus-sound`. The stored value is `"true"` or `"false"`.
- The runner reads the value once. A missing value turns sound on.
- The choice stays on the device. Reason: it is a device setting, not session data.
- No code stores the session totals in the browser.

## Invariants

- One POST is sent for each completed focus or custom run.
- Breaks, resets, skips and mode switches store no row.
- Day totals count rows by `startedAt` in the owner local day.
- A failed insert or failed read stores no row.
- The Focus view never shows zero for a read that has not succeeded.
- The server accepts only the input ranges in the stored sessions section.
  - Reason: not stated in the code beyond the 180 limit.

## Current limits

- The timer is not resumed after a reload or in another tab. A row exists only after a run completes.
- No screen edits `parkNote`.
- No screen lists sessions. The totals cover the current day only.
- No AI or MCP tool reads focus sessions.
- Totals from the old `lifeos-focus-<date>` browser key are not migrated. At most one day of counts is lost.

## Tests

- `src/__tests__/focus-sessions.test.ts` tests the service and the route.
- `src/components/life-os/__tests__/focus-timer-runner.test.tsx` tests the completion flow.

## Related decisions

- None yet.
