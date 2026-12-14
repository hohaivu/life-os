# Metrics

The metrics domain measures how much of the owner's time the system uses. It records upkeep time, entry abandonment and the time to resume after an absence. It never asks the owner for input. The owner reads the results in the System cost card on Insights.

## Terms

- **Upkeep surface**: a screen where the owner maintains the system. The surfaces are `check_in`, `inbox`, `proposals` and `fix_data`.
- **Upkeep span**: one run of interaction on an upkeep surface. Each span stores one `upkeep` event.
- **Entry surface**: a place where the owner captures a new item. The surfaces are `quick_capture` and `item_editor`.
- **Entry opening**: one time an entry surface opens until it closes.
- **Entry outcome**: `entry_saved` or `entry_abandoned`. One entry opening stores at most one outcome.
- **Abandoned entry**: an entry opening that closes with a non-empty draft and no save.
- **Local day key**: the calendar date in the user timezone, written as `YYYY-MM-DD`.
- **Absence**: a gap of 2 or more local days between two consecutive active days.
- **Activity**: a stored timestamp from one of the activity sources. See Activity sources.

## Entry points

| Entry point                        | Code                                              | Purpose                                                  |
| ---------------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| `POST /api/usage-events`           | `src/routes/api/usage-events.ts`                  | Stores one usage event.                                  |
| `recordUsage`                      | `src/lib/hooks.ts`                                | Sends one event from the web client.                     |
| `useUpkeepSpan`, `useEntryOutcome` | `src/lib/usage.ts`                                | Time upkeep spans and record entry outcomes.             |
| `getSystemCost`                    | `src/lib/services/usage-metrics.ts`               | Builds the card data from stored rows.                   |
| `GET /api/insights`                | `src/routes/api/insights.ts`                      | Returns the card data in the `systemCost` field.         |
| System cost card                   | `src/components/life-os/system-cost-card.tsx`     | Shows the data on the Insights screen.                   |

## Usage events

The `UsageEvent` table stores one row for each event. The table has `id`, `kind`, `surface`, `durationMs` (nullable), `createdAt` and an index on `createdAt`.

| `kind`            | `surface`                                       | `durationMs`                    |
| ----------------- | ----------------------------------------------- | ------------------------------- |
| `upkeep`          | `check_in`, `inbox`, `proposals` or `fix_data`  | Required. An integer from 1 to 600000. |
| `entry_saved`     | `quick_capture` or `item_editor`                | Not allowed.                    |
| `entry_abandoned` | `quick_capture` or `item_editor`                | Not allowed.                    |

- `POST /api/usage-events` rejects any other kind, surface or key with 400.
- Reason for strict keys: the route accepts only the fields in this table. The code does not state a further reason.
- The route has no retention. Reason: the table stays small at single-user volume. Shortcut: add a `deleteMany` in the morning cron when rows exceed about 100,000.

## Client recording

- `recordUsage` sends a `keepalive` POST. It ignores failures.
- Reason for ignoring failures: the code comment states that metrics must never throw into or wait inside UI code.
- A failed POST changes no UI state.

## Upkeep spans

`useUpkeepSpan` times interaction on one upkeep surface. The surface passes the handler to `onPointerDownCapture` and `onKeyDownCapture`.

1. A span starts at the first pointer or key interaction.
2. A gap of more than 120 seconds ends the span. The next interaction starts a new span.
3. A span ends when the tab becomes hidden, when the surface becomes inactive, or when the surface unmounts.
4. A span stores `last − first + 5000` ms. The stored value never exceeds 600000 ms.
5. A span with no interaction stores no event.

- Reason for the 5-second floor: a one-tap check-in still needs a few seconds of reading and deciding.
- Reason for the 120-second gap: not stated in the code.
- Reason for the 600000 ms cap: not stated in the code.

The span counts only while its surface is active:

| Surface     | Code                                          | Active when                                        |
| ----------- | --------------------------------------------- | -------------------------------------------------- |
| `check_in`  | `src/components/life-os/check-in-card.tsx`    | The owner has no check-in for today.               |
| `inbox`     | `src/components/life-os/views/inbox-view.tsx` | The Inbox view is mounted.                         |
| `proposals` | `src/components/life-os/pending-actions-panel.tsx` | The panel has at least one pending action.     |
| `fix_data`  | `src/components/life-os/item-editor.tsx` and `item-detail-sheet.tsx` | The ItemEditor is in edit mode, or the detail sheet is open. |

- Upkeep time measures web interaction only. Slack approvals and chat corrections are not timed.
- Reason: the span is a proxy for time on each screen. The plan records this trade-off.

## Entry outcomes

`useEntryOutcome` runs for each entry opening of QuickCapture and of the ItemEditor in create mode.

- A successful save stores `entry_saved` once. A second save in the same opening stores nothing.
- A close with a non-empty trimmed draft and no save stores `entry_abandoned`.
- A close with an empty draft stores nothing.
- A failed save stores nothing. The surface stays open, so a later close can store `entry_abandoned`.
- ItemEditor edit mode stores no entry event.
- Slack and chat capture never store entry events. Reason: they cannot be abandoned in the app.

### QuickCapture hand-off

The "Chi tiết hơn →" button moves the draft to the ItemEditor.

1. QuickCapture clears its draft.
2. QuickCapture closes without an outcome.
3. The ItemEditor opens with the text as its title and records the outcome.

Reason: the code comment states that the editor counts the entry, so the opening is not abandoned.

## Windows and calculations

`getSystemCost(prisma, now, timezone)` uses rolling windows that end at `now`.

| Block                  | Window  | Source                                |
| ---------------------- | ------- | ------------------------------------- |
| Upkeep minutes         | 7 days  | `upkeep` events                       |
| Entry abandonment      | 30 days | `entry_saved` and `entry_abandoned`   |
| Time to resume         | 90 days | Activity sources                      |

### Upkeep

- Each surface sums its `durationMs` and rounds the sum to whole minutes.
- `totalMinutes` is the sum of the rounded surface values. It is not a rounded sum of raw milliseconds.

### Entry abandonment

- `started` is the number of entry events in 30 days. It equals `saved + abandoned`.
- `rate` is `abandoned / started`. It is `null` when `started` is 0.
- `bySurface` gives the same counts for each entry surface.

### Time to resume

1. The code maps each activity timestamp to its local day key in the user timezone.
2. The code keeps each distinct day key once and sorts the keys.
3. The code takes the gap in days between each pair of consecutive keys.
4. Each gap of 2 or more days is an absence. A gap of 1 means consecutive days.

The block reports four values:

- `daysSinceLastActive`: today's day key minus the latest active day key. `null` without activity in 90 days.
- `lastResumeDays`: the length of the most recent absence. `null` without an absence.
- `medianResumeDays`: the median absence length. `null` without an absence. For an even count, the median is the mean of the two middle values.
- `resumeCount`: the number of absences. It is `0` without an absence.

Reason for local day keys: the plan defines absence in local days.

## Activity sources

`getActivityTimestamps` in `src/lib/services/usage-metrics.ts` is the only list of activity sources. It reads:

- `Item.createdAt`
- `Item.completedAt`, when it is set
- `HabitLog.createdAt`
- `AgentMessage.createdAt`, for messages with role `user`
- `CheckIn.createdAt`

- `Item.updatedAt` is not an activity source. Reason: the code comment states that the scheduler changes it.
- App opens and page views are not activity sources. Reason: the plan records that opening the app often does not show success.

Clean Slate and time to resume share this list. Time to resume reads all timestamps in 90 days.

### Last active for Clean Slate

`computeLastActiveAt` (`src/lib/services/clean-slate.ts`) returns the newest timestamp from the activity sources, or `null` when none exists.

- It reads only the newest timestamp of each source, then returns the newest of those.
- It counts CheckIn rows as activity.
- Reason for ignoring `Item.updatedAt`: the code comment states that the scheduler changes it.

## Insights endpoint

`GET /api/insights` (`src/routes/api/insights.ts`) returns these fields:

| Field           | Window                              | Content                                                         |
| --------------- | ----------------------------------- | --------------------------------------------------------------- |
| `moodTrend`     | Reviews since the 30-day cutoff     | One row per review with mood and energy.                        |
| `habitMatrix`   | 14 day keys; habit logs since the 30-day cutoff | Consistency percentage and a done flag for each day.       |
| `finance`       | Monthly finance summary             | Income, expenses, net, subscriptions and savings goals.         |
| `dailyActivity` | 30 day keys                         | Items created and completed on each day.                        |
| `projectHealth` | Active projects                     | Progress, task counts and overdue count for each project.       |
| `reviewCount`   | Reviews since the 30-day cutoff     | Count of reviews.                                               |
| `systemCost`    | See Windows and calculations        | The System cost card data.                                      |

- The 30-day cutoff is 30 calendar days before today, at server-local midnight.
- Day keys are the UTC calendar date of each stored timestamp.
- Reason for the 14-day habit matrix: not stated in the code.
- Reason for the UTC day keys: not stated in the code.

## System cost card

The card on the Insights screen shows three blocks.

1. **Upkeep, last 7 days**: a total in minutes and one row for each upkeep surface.
2. **Time to resume**: `daysSinceLastActive`, `lastResumeDays` and the row labelled "Median comeback gap (90 days)".
3. **Entry abandonment, last 30 days**: the rate as a percentage, and the counts `abandoned / started` for each entry surface.

- A missing value shows "—".
- The card has no input control and no call to action.
- The card wording does not judge absence. It shows no streak and no warning colour for days away.
- No Slack message, notification or other screen shows these metrics. Reason: the owner ruled that the metrics stay passive.

## Decisions

- `docs/decisions/2026-12-14-internal-metrics-passive-client-spans.md`: the metrics use client interaction events in the app database.
