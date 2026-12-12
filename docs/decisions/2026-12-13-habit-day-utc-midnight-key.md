# Store the habit day as UTC midnight of the local day key

## Context

A HabitLog `date` is a timestamp. The AI tool wrote UTC midnight of the user's day key. The Web route wrote server-local midnight. A timestamp at local midnight moves to another day when the timezone changes or the server timezone changes.

## Decision

A HabitLog row stores its day as `YYYY-MM-DDT00:00:00.000Z`. The day key is the local calendar day in the effective timezone. Readers return the key with the UTC date part of the stored value.

## Consequence

- A timezone change does not move existing rows to another day.
- Every reader uses `toStoredDateKey`. No reader formats a stored row with a local timezone.
- Web rows written before this rule keep server-local midnight. They are not migrated.
- On a server east of UTC, those old rows show one day early.
