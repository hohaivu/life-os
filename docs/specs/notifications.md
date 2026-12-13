# Notifications

The notifications domain decides which scheduled messages the app sends to the owner. It groups each message, applies the owner's quiet mode and quiet hours, and then sends or skips the message.

## Terms

- **Group:** a named class of message. The app has four groups: `consequence`, `voluntary`, `suggestion`, and `info`.
- **Quiet mode:** a switch that holds every message except group `consequence`.
- **Quiet hours:** a daily time window in the owner's timezone. The default window is 22:00 to 07:00.
- **Cron job:** a scheduled HTTP request that runs one sender. The route is `/api/cron/<job>`.
- **Held message:** a message that the policy skips. The app does not queue or digest a held message.

## Entry points

| Entry point | Code | Purpose |
| --- | --- | --- |
| `GET` and `POST /api/cron/<job>` | `src/routes/api/cron/$job.ts` | Runs one cron job after the secret check. |
| Notification policy | `src/lib/notification-policy.ts` | Maps each job to a group and decides send or skip. |
| Preferences API | `src/routes/api/preferences.ts` | Reads and writes the `notifications` preference. |
| Settings card | `src/components/life-os/notification-settings-card.tsx` | Lets the owner edit groups, quiet mode, and quiet hours. |
| Browser alert | `src/components/life-os/notifications.tsx` | Shows the due-today browser alert. |

## Groups and jobs

Each cron job belongs to one group. The policy reads this mapping.

| Job | Group | Reason |
| --- | --- | --- |
| `reminders` | `consequence` | Reason: not stated in the code. |
| `midday` | `voluntary` | Reason: not stated in the code. |
| `evening` | `suggestion` | Reason: not stated in the code. |
| `morning` | `info` | Reason: not stated in the code. |
| `weekly` | `info` | Reason: not stated in the code. |

The `scheduler` job is not a notification job. It runs without the policy gate.

## Send decision

The policy checks the rules in this order. The first rule that matches decides the result.

1. A `consequence` message always sends.
2. When quiet mode is on, the policy skips the message with reason `quiet_mode`.
3. When the group is off, the policy skips the message with reason `group_off`.
4. When the time is inside quiet hours, the policy skips the message with reason `quiet_hours`.
5. Otherwise the policy sends the message.

Quiet hours use the window start inclusive and the window end exclusive. A window that starts after it ends wraps past midnight. A window with equal start and end has no effect. A missing window has no effect.

## Gate order in cron

The cron route checks in this order:

1. It checks the `CRON_SECRET` bearer header.
2. It skips with `Slack is not configured` when Slack is not set up.
3. For a notification job, it applies the policy gate. A skipped job returns before the lock.
4. It acquires a lock row in `NotificationLog`. A duplicate lock returns `already_executed`.
5. It runs the sender.

Reason: the gate runs before the lock, so a held job does not write a lock row. The code does not state the reason for this order.

## Preferences

- The preference key is `notifications`. It holds the four group flags, quiet mode, and quiet hours.
- The `PATCH /api/preferences` route merges the `notifications` object one level deep.
- A quiet hours value of `null` stays `null`. It means no window.
- The settings card edits the same key that the policy reads.

## Invariants

- A `consequence` message is never held by quiet mode, group flags, or quiet hours. Reason: the owner cannot turn off group 1.
- A held message is dropped. It is not queued or digested. Reason: see the decision `2026-12-13-notification-groups-and-quiet-hours.md`.
- Quiet hours use the owner's timezone. Reason: the owner sees quiet hours in local time.

## Open questions

- `src/routes/api/cron/$job.ts:106-131`: the policy gate runs before the `morning` branch calls `runScheduler`. When the `morning` job is held, the scheduler does not run that day. The code does not state whether this is intended. `vercel.json` shows `morning` as the only Vercel cron. The recurring task and finance advancement in `src/lib/services/scheduler.ts:80-186` may then skip a day.
- `src/components/life-os/notifications.tsx:22-25`: the browser alert uses the `voluntary` group. The file has only a due-today branch and no overdue branch. The code does not state why overdue alerts are absent.

## Related decisions

- `docs/decisions/2026-12-13-notification-groups-and-quiet-hours.md`
