# Reminders

The reminders domain stores due times for Items and sends them to Slack. The AI creates, lists and cancels reminders. The morning digest and the `reminders` cron job deliver them. Read this page to find the reminder model, the AI tool, the time rules and the delivery rules.

## Terms

- **Item**: a Life OS record, such as a task. A reminder belongs to one Item.
- **Reminder**: a row that asks for a Slack message at `remindAt`.
- **Wall time**: a time with no offset. The app reads it in the user timezone.
- **User timezone**: the timezone for wall times. `loadStoredPrefs` reads `prefs.timezone` from `Setting` (`prefs-<userId>`). `getEffectiveTimezone` uses that value first, then `USER_TIMEZONE`, then `Asia/Ho_Chi_Minh`.
- **Local day**: the calendar day in the user timezone.
- **Morning digest**: the Slack message that the `morning` cron job sends.
- **Manager tool**: a tool that the AI agent calls. `buildManagerTools` builds the set.
- **NotificationLog**: a table with a unique pair of `jobKey` and `dateKey`. Cron jobs use it as a lock.

## Entry points

| Entry point               | Code                                                        | Purpose                                                                    |
| ------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `manageReminder` tool     | `src/lib/ai/reminder-tools.ts` (`buildReminderTools`)       | Lists, creates and deletes reminders.                                      |
| Manager tool set          | `src/lib/ai/tools.ts` (`buildManagerTools`)                 | Adds `manageReminder` to the tools of every manager surface.               |
| Web AI chat and proposals | `src/routes/api/ai/chat.ts`, `src/routes/api/ai/propose.ts` | Run `runManagerAgent`, which exposes `manageReminder`.                     |
| Slack events              | `src/routes/api/slack/events.ts`                            | Runs `runManagerAgent` for Slack messages, which exposes `manageReminder`. |
| MCP server                | `src/lib/mcp/server.ts`                                     | Registers the manager tools, including `manageReminder`.                   |
| Cron route                | `src/routes/api/cron/$job.ts` (`/api/cron/{job}`)           | Runs the `morning` and `reminders` jobs.                                   |

There is no REST endpoint and no web screen for reminders. Reason: the owner decided that the AI is the only interface. See the decision file.

## Model

`Reminder` is a Prisma model in `prisma/schema.prisma`. Each row belongs to one Item.

- `itemId` is required. Deleting the Item deletes its reminders. Reason: not stated in the code.
- `remindAt` is the time when the reminder is due.
- `sent` starts as false. `sentAt` stays empty until the row is marked sent.
- `type` and `channel` store the defaults `notification` and `slack`. No code reads them. Reason: not stated in the code.

## Creating, listing and deleting reminders

The AI calls the `manageReminder` tool. Each call runs one action.

- `create` takes `itemId` and `remindAt`. It returns the new row, with `remindAt` in ISO form and `remindAtLocal` as `YYYY-MM-DDTHH:mm` in the user timezone.
- `create` fails with `Item not found` and writes no row when the Item does not exist.
- `list` takes optional `itemId`, `includeSent` and `limit`. `includeSent` defaults to false. `limit` takes 1 to 50 and defaults to 50.
- `list` returns reminders in ascending `remindAt` order. Each row includes the Item `id`, `title`, `type` and `status`.
- `delete` takes `id` and removes the row. It is a hard delete. It fails with `Reminder not found` for an unknown id.

Reason for the actions and errors above: not stated in the code.

- If no Item exists, the AI creates one first with `manageTask` or `quickCaptureItem`. Reason: not stated in the code.

## Parsing `remindAt`

`parseRemindAt` in `src/lib/services/reminders.ts` turns the input into a UTC instant.

- A value with `Z` or `±HH:MM` is an absolute instant. Reason: not stated in the code.
- A value `YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss` is a wall time in the user timezone. Reason: not stated in the code.
- A value `YYYY-MM-DD` alone is midnight at the start of that local day. If midnight occurs twice, the earlier instant applies. Reason: not stated in the code.
- A wall time reads its offset again until the offset stops changing. Reason: the code comment says the offset is resolved iteratively for DST transitions.
- A wall time in a spring-forward gap resolves to the instant after the gap. Reason: not stated in the code. The code comment describes the behaviour only.
- Years 0000 to 0099 keep their year. The code does not map them to 1900 to 1999. Reason: the code comment says the offset calculation avoids that mapping.
- Any other value fails with `Invalid remindAt: "<input>"`. This includes impossible dates. Reason: not stated in the code.

## Morning digest delivery

The `morning` job runs when Vercel calls `/api/cron/morning` at `30 0 * * *`. That is 00:30 UTC, which is 07:30 in UTC+7, the default timezone.

Before the Slack check and the notification policy gate, `morning` tries to take the daily `scheduler` lock (`channel: "system"`). When it gets that lock, it runs `runScheduler`. Reason: `vercel.json` schedules only `morning`, so the daily scheduler runs even when the route skips the briefing.

The `morning` job belongs to notification group `info` (see `docs/specs/notifications.md`). The policy gate skips the briefing when `quietMode` is `true` (`quiet_mode`), `info` is `false` (`group_off`) or the local time is inside `quietHours` (`quiet_hours`). When the gate skips `morning`, the route takes no `morning` lock and posts nothing. Due reminders stay unsent until a later digest.

When the gate allows the briefing and the route takes the `morning` lock:

1. The job selects up to 20 unsent reminders with `remindAt` before the start of the next local day. The earliest reminder comes first. Reason: not stated in the code. A fixed 24-hour span selects the wrong hour on a DST day.
2. The job adds a `⏰ Nhắc hôm nay:` section after the today-tasks section. Reason: not stated in the code.
3. The job posts the digest to the Slack default destination. That destination is #today when `SLACK_TODAY_CHANNEL_ID` is set, and otherwise the fallback order in `docs/specs/slack.md`.
4. The job marks the selected reminders as sent only when Slack returns `ok`. Reason: not stated in the code. An unsent row stays eligible for a later digest.

The reminder lines go into one or more Slack `section` blocks. Each block has at most 2,800 characters. The header appears in the first block only. Reason: not stated in the code. A line longer than 2,800 characters ends with `…`.

Each reminder line uses these rules:

- A reminder due on the local day of the digest shows `• HH:mm — <title>`.
- A reminder from an earlier local day shows `• YYYY-MM-DD HH:mm — <title>`. Reason: not stated in the code.
- Times use the 24-hour format in the user timezone.
- With no reminders due, the section is absent. Reason: not stated in the code.
- A reminder created before a digest that covers its local day is included in that digest.
- A reminder due on a day whose digest already ran is eligible for the next morning's digest. It is subject to the 20-row batch limit and Slack delivery. Reason: see the decision file.
- The batch takes the oldest unsent rows first. A newer reminder can wait for a later digest while older rows fill the batch. Reason: not stated in the code.

## Reminders job

The `reminders` job runs at `/api/cron/reminders`. No schedule calls it, and `vercel.json` lists only the `morning` job.

1. The job selects up to 20 unsent reminders due now.
2. The job posts `⏰ Nhắc nhẹ: *<title>*` to the Slack default destination for each reminder. That destination is #today when `SLACK_TODAY_CHANNEL_ID` is set, and otherwise the fallback order in `docs/specs/slack.md`.
3. The job marks each reminder sent only when Slack returns `ok`.

- The `reminders` job belongs to notification group `consequence`. The policy gate never holds it, so it always sends when Slack is configured. Reason: see `docs/specs/notifications.md`.
- The lock key includes the minute, so the job runs at most once in each minute. Reason: the code comment says the minute key lets reminders fire throughout the day.
- An external scheduler or Vercel Pro can call the route. The request needs `Authorization: Bearer <CRON_SECRET>`. Reason: see the decision file.

## Delivery guarantee and retries

Delivery is at least once, on a best-effort basis. A reminder can post more than once. Reason: not stated in the code. See the decision file.

A repeat post happens in this case: Slack accepts a post, and the sent-state write then fails. The row stays unsent. Reason: the Slack post and the sent-state write are separate calls.

- Morning digest, Slack does not return `ok`: the rows stay unsent. The same-day lock blocks another run that day. The next local day's digest selects them.
- Morning digest, Slack returns `ok` but the sent-state write fails: the request fails. The next local day's digest posts the rows again.
- Reminders job, Slack does not return `ok`: the row stays unsent. A run in a later minute can select it.
- Reminders job, Slack returns `ok` but the sent-state write fails: the request fails. A run in a later minute posts the row again.

Reason for the retry rules above: not stated in the code.

## Cron route

`handleCron` in `src/routes/api/cron/$job.ts` serves `GET` and `POST` for `/api/cron/{job}`.

- Each request needs `Authorization: Bearer <CRON_SECRET>`. The route compares the token with `crypto.timingSafeEqual`. Reason: not stated in the code.
- If `CRON_SECRET` is not set, every request gets HTTP 401. Reason: not stated in the code.
- The route accepts `scheduler` and the notification jobs in `JOB_GROUP`. Any other job name gets HTTP 404. Reason: not stated in the code.
- The route loads preferences with `loadStoredPrefs` to read `timezone`, `currency` and `notifications`. Reason: not stated in the code.
- For `morning`, the route tries to take the `scheduler` lock (`channel: "system"`) and run `runScheduler` before the Slack check and the policy gate. Reason: the code comment states single-cron deploys (`vercel.json`) must run the daily scheduler before Slack or policy gates.
- Every job except `scheduler` returns `skipped: true` with `reason: Slack is not configured` when Slack is not configured. It takes no Slack job lock, although `morning` already attempted the `scheduler` lock. Reason: not stated in the code.
- For notification jobs, the route checks `shouldSend(prefs.notifications, JOB_GROUP[job], now, timezone)` before it takes the Slack job lock. A skipped job returns `skipped: true` with `quiet_mode`, `group_off` or `quiet_hours`.
  - `morning` belongs to group `info`. The gate skips it under `quietMode`, `info: false` or `quietHours`. Due reminders stay unsent until a later digest.
  - `reminders` belongs to group `consequence`. It always passes the policy gate and always sends when Slack is configured.
  - Reason: see `docs/specs/notifications.md`.
- After the gate passes, the route inserts a NotificationLog row with `jobKey`, `dateKey` and `channel: "slack"`. A duplicate pair returns `skipped: true` with `reason: already_executed`. Reason: not stated in the code.
- The lock stays in place when the job fails later. The route does not remove it. Reason: not stated in the code.
- The `dateKey` is the week key for `weekly`, the local date and minute for `reminders`, and the local date for other jobs. Reason for `reminders`: the code comment says it allows periodic runs.

## Invariants

- A row with `sent` true is never selected by `findDueReminders`. Reason: not stated in the code.
- `markRemindersSent` changes only rows with `sent` false. An existing `sentAt` never changes. Reason: not stated in the code.
- A row is marked sent only after Slack returns `ok`. Reason: not stated in the code.
- Each cron job runs once for each `jobKey` and `dateKey` pair. Reason: not stated in the code.
- A reminder is delivered at least once. It can post again after a failed sent-state write. Reason: see the decision file.

## Related decisions

- `docs/decisions/2026-12-13-reminders-morning-digest.md`

## Tests

- `src/__tests__/reminders.test.ts` covers the tool, parsing, the morning digest and the cron rules.
