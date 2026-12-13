# Notification groups and quiet hours

## Context

The app sent every scheduled message on one schedule with no owner control. The owner needs fewer messages at night and a way to stop non-urgent messages.

## Decision

- The app groups each cron job into one of four groups: `consequence`, `voluntary`, `suggestion`, and `info`.
- Group `consequence` is always on and never held.
- Quiet mode holds every message except group `consequence`.
- Quiet hours default to 22:00 to 07:00 in the owner's timezone.
- A held message is skipped. It is not queued or digested.

## Consequence

- The owner loses held messages. A message skipped at night does not arrive later.
- The `morning` job is held during quiet hours or when its group is off. Its recurring task advancement then does not run that day. See `docs/specs/notifications.md` open questions.
- Deferred and not built: digest, 2-hour gate, calendar gate, and Slack mute.
