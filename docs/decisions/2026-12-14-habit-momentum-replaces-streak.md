# Habit momentum replaces the streak

## Context

Report §4.2 and §4.4 ask for progress that recovers fast after a gap and does not punish breaks. A minimum version of a habit must count as a done day.

## Decision

A rolling 7-day momentum replaces `metadata.streak`. It shows the last 7 local days, oldest first, as `normal`, `minimum` or none. No code reads or writes the streak. Old streak values are not migrated.

## Consequence

- The momentum shows only 7 days, not long-run totals. This is on purpose: momentum recovers fast after a gap (report §4.2).
- Legacy `streak` keys stay in stored metadata and are ignored.
- `/api/stats` drops `doneThisWeek`, which counted from server-local Sunday.
