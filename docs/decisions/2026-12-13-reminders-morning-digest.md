# Reminders are delivered in the morning digest

## Context

The owner decided that reminders have no web screen. The owner also decided on no external scheduler and no paid plan for now. Vercel Hobby runs crons at most once a day, with up to ±59 minutes of precision. Neon pg_cron does not run while compute is scaled to zero. A frequent external ping keeps Neon awake and uses compute hours.

## Decision

- Reminders are created, listed and cancelled only through the `manageReminder` AI tool.
- Reminders are delivered in the existing 07:30 morning Slack message.
- Delivery is at least once, on a best-effort basis, not at most once.
- The item-scoped REST API is removed, because nothing used it.

## Consequence

- Precision is one day. A reminder due on a day whose digest already ran is sent in the next morning's digest, subject to the 20-row batch limit and Slack delivery.
- A reminder can post twice. This happens when Slack accepts a post and the sent-state write then fails.
- Upgrade path: point an external scheduler at `/api/cron/reminders`, or move to Vercel Pro.
