# Check-in table, legacy Review rows kept

## Context

The old dashboard MoodCheckIn created daily Review rows with the note `Quick check-in from dashboard`. An unpicked value was saved as a silent default of 3, so part of that data is not real. The old scale was 1 to 5. The energy scale is now 1 to 3, and mood is -2 to +2, so a copy loses information.

## Decision

- The check-in moves to its own `CheckIn` table.
- The existing Review rows stay in place. No migration copies or deletes them.

## Consequence

- Owner data cannot be restored after a delete, so no delete runs.
- The old rows still appear as past daily reviews in Reviews, the Insights mood trend and On This Day.
- Later features read only today's check-in, so old rows add nothing to them.
