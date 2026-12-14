# Notifications

The notifications domain decides which scheduled messages the app sends to the owner. It groups each message, applies the owner's quiet mode and quiet hours, and then sends or skips the message.

## Terms

- **Group:** a named class of message. The app has four groups: `consequence`, `voluntary`, `suggestion`, and `info`.
- **Quiet mode:** a switch that holds every message except group `consequence`.
- **Quiet hours:** a daily time window in the owner's timezone. The default window is 22:00 to 07:00.
- **Cron job:** a scheduled HTTP request that runs one job. The route is `/api/cron/<job>`.
- **Scheduler:** the daily job that advances recurring items and finance data. It is not a notification.
- **Held message:** a message that the policy skips. The app does not queue or digest a held message.

## Entry points

| Entry point                      | Code                                                    | Purpose                                                  |
| -------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| `GET` and `POST /api/cron/<job>` | `src/routes/api/cron/$job.ts`                           | Runs one cron job after the secret check.                |
| Notification policy              | `src/lib/notification-policy.ts`                        | Maps each job to a group and decides send or skip.       |
| Preferences API                  | `src/routes/api/preferences.ts`                         | Reads and writes the `notifications` preference.         |
| Settings card                    | `src/components/life-os/notification-settings-card.tsx` | Lets the owner edit groups, quiet mode, and quiet hours. |
| Browser alert                    | `src/components/life-os/notifications.tsx`              | Shows the due-today browser alert.                       |

## Groups and jobs

Each cron job belongs to one group. The policy reads this mapping.

| Job or alert            | Group         | Reason                          |
| ----------------------- | ------------- | ------------------------------- |
| `reminders`             | `consequence` | Reason: not stated in the code. |
| `midday`                | `voluntary`   | Reason: not stated in the code. |
| `evening`               | `suggestion`  | Reason: not stated in the code. |
| `morning`               | `info`        | Reason: not stated in the code. |
| `weekly`                | `info`        | Reason: not stated in the code. |
| Browser due-today alert | `voluntary`   | Reason: report §4.3.            |

- The group 1 row in the settings card stays on and locked. The card says that the owner cannot turn it off because it is a real consequence.
- The `scheduler` job has no group. It runs without the policy gate.
- The memory insight pass has no group. It runs without the policy gate. See `docs/specs/memory.md`.
- The `morning` job runs the scheduler and the memory insight pass too. See Cron order.
- The `morning` (`info`) briefing also lists up to 20 due reminders (`⏰ Nhắc hôm nay:`). It marks them sent only when Slack returns `ok`. When the policy skips `morning`, those reminders stay unsent until a later digest (see `docs/specs/reminders.md`).

## Send decision

The policy checks the rules in this order. The first rule that matches decides the result.

1. A `consequence` message always sends.
2. When quiet mode is on, the policy skips the message with reason `quiet_mode`.
3. When the group is off, the policy skips the message with reason `group_off`.
4. When the time is inside quiet hours, the policy skips the message with reason `quiet_hours`.
5. Otherwise the policy sends the message.

Quiet hours use the window start inclusive and the window end exclusive. A window that starts after it ends wraps past midnight. A window with equal start and end has no effect. A missing window has no effect.

## Cron order

The cron route runs these steps in order:

1. It checks the `CRON_SECRET` bearer header. A failed check returns `401`.
2. It accepts only the `scheduler` job or a notification job. Any other name returns `404`.
3. The `scheduler` job acquires the lock `scheduler` for the day. A duplicate lock returns `already_executed`. Otherwise it runs the scheduler and returns.
4. The `morning` job acquires the system lock `scheduler` for the day. When it gets the lock, it runs the scheduler before the Slack check and the policy gate.
5. The `morning` job starts the memory insight pass in the background. The route does not wait for the pass. Inside the pass, the system lock `memory` for the day is taken first. A second call on the same day skips the pass.
6. When Slack is not configured, the route returns `skipped` with reason `Slack is not configured`.
7. For a notification job, the policy gate runs. A held message returns `skipped` with its reason, before the Slack lock is written.
8. The route acquires the Slack lock row for the job and the day, on the Slack channel. A duplicate lock returns `already_executed`.
9. The job body runs. The `morning` job posts the Slack briefing with up to 20 due reminders (`⏰ Nhắc hôm nay:`). It marks those reminders sent only when Slack returns `ok`.

The `morning` response carries the `scheduler` summary when the scheduler ran. It has no memory field. The memory outcome goes to the server log only.

Lock types: the `scheduler` and `memory` locks are system locks for the day (channel `system`). The Slack lock is the lock on the Slack channel. Only the Slack lock is skipped when a message is held.

What survives a held briefing: the scheduler run, the `scheduler` and `memory` system locks, and the memory insight pass. The held `morning` message writes no Slack lock and sends nothing.

Reason: the owner rule is that the scheduler is never gated. The `morning` job is the only Vercel cron in `vercel.json`, so it runs the scheduler even when its briefing is held. The memory pass follows the scheduler placement, and it runs in the background so it never delays the briefing. See `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`.

Note: the scheduler lock is written before the scheduler runs. A failed run leaves the day locked. See Open questions. The `memory` lock works the same way. A failed pass leaves the day locked. See `docs/specs/memory.md`, Insight pass failures.

## Browser alert

- The browser alert needs notification permission from the browser.
- The alert sends one message per browser session when at least one task is due today. It stores the session flag `lifeos-notified`.
- The alert checks the `voluntary` group with the same policy function. It can be held by quiet mode, the group switch, or quiet hours.
- The alert has no overdue branch.

Reason: report §4.3 maps the alert to the voluntary group.

## Preferences

- The preference key is `notifications`. It holds the four group flags, quiet mode, and quiet hours.
- The defaults turn every group on, turn quiet mode off, and set quiet hours to 22:00 to 07:00.
- The `PATCH /api/preferences` route merges the `notifications` object one level deep.
- A quiet hours value of `null` stays `null`. It means no window.
- An invalid time value returns `400`.
- The settings card edits the same key that the policy reads.
- The settings card tells the owner that optional notifications are skipped while quiet mode is on, and that new ones resume when quiet mode is off.

## Invariants

- A `consequence` message is never held by quiet mode, group flags, or quiet hours. Reason: the owner cannot turn off group 1.
- A held message is dropped. It is not queued or digested. Reason: see the decision `2026-12-13-notification-groups-and-quiet-hours.md`.
- Quiet hours use the owner's timezone. Reason: the owner sees quiet hours in local time.
- The `morning` job runs the scheduler before the policy gate. Reason: the scheduler must not depend on the owner's notification settings.
- The `morning` job starts the memory insight pass before the policy gate, in the background. Reason: the code comment says the pass must never delay the briefing.

## Open questions

- `src/routes/api/cron/$job.ts`: the scheduler lock is written before `runScheduler` runs. When the scheduler throws, the day stays locked and the scheduler does not run again that day. The code does not state whether this is intended.

## Related decisions

- `docs/decisions/2026-12-13-notification-groups-and-quiet-hours.md`
- `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`
