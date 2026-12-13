# Items

The items domain stores tasks, notes, ideas, and other personal records in the `Item` table. It also holds the commitment state, the real deadline, the promise, and the Clean Slate offer.

## Terms

- **Commitment:** the owner's stance on an item. It has four values: `idea`, `want`, `commit`, and `scheduled`.
- **Hard deadline:** a real deadline that the system never moves. The column is `hardDeadline`.
- **Promised to:** the person or party that the owner promised the item to. The column is `promisedTo`.
- **Obligation:** an item with a hard deadline or a promise.
- **Clean Slate:** a one-time offer that moves old soft dates. See `docs/decisions/2026-12-13-clean-slate-offered-not-automatic.md`.

## Entry points

| Entry point | Code | Purpose |
| --- | --- | --- |
| `GET` and `POST /api/items` | `src/routes/api/items/index.ts` | Lists and creates items. |
| `GET`, `PATCH`, `DELETE /api/items/:id` | `src/routes/api/items/$id/index.ts` | Reads, changes, and deletes one item. |
| `GET` and `POST /api/inbox` | `src/routes/api/inbox.ts` | Lists the inbox and captures a quick item. |
| Quick Capture tool | `src/lib/ai/tools.ts` (`quickCaptureItem`) | Lets the assistant capture an item. |
| Clean Slate service | `src/lib/services/clean-slate.ts` | Computes, applies, undoes, and dismisses the offer. |

## Commitment states

Each item has one commitment value. The database default is `commit` for items created through `/api/items`. The capture path defaults to `idea`.

Reason: the owner states that a quick capture is an idea until the owner decides otherwise.

| Value | Meaning |
| --- | --- |
| `idea` | The owner captured the item. The owner has not decided to do it. |
| `want` | The owner wants to do the item. No commitment is made. |
| `commit` | The owner commits to do the item. |
| `scheduled` | The owner commits and sets a date or time block. |

## Obligation fields

- `hardDeadline` is a boolean with default `false`.
- `promisedTo` is an optional text field.
- The normalization step runs on every write. It keeps the two fields consistent with the commitment value. Reason: the owner needs one rule for obligations on every write path.
- The assistant cannot change an obligation field without owner confirmation. See `docs/specs/assistant.md`.

## Real deadline rules

- The system never moves an item with `hardDeadline` set to `true`. Reason: the owner states that real deadlines stay fixed.
- Clean Slate never changes a real deadline. Reason: the owner states that Clean Slate touches soft dates only.
- Reschedule proposals show the obligation flags to the owner. Reason: the owner must see the cost before confirming a move.

## Face-safe display rules

Face-safe means the UI does not show judgment about lateness. The rules apply to every view.

- The UI does not show the words overdue, days ago, or amber warning for a late item. Reason: the owner asked for neutral wording.
- The UI shows the date and the next step only. Reason: the owner wants the next action to stay clear.
- The `dateColor` and `smartDate` helpers in `src/lib/dates.ts` do not return a warning color for past dates.

## Chips

- A chip shows the commitment value in short form.
- A chip shows `hard` when `hardDeadline` is `true`.
- A chip shows the `promisedTo` value when the field is set.

## Quick Capture flow

1. The owner enters a title in Quick Capture.
2. The app creates the item with commitment `idea`.
3. The owner changes the commitment to `commit` or `scheduled` when needed.
4. The app saves the new value through `PATCH /api/items/:id`.

## Clean Slate

- Clean Slate is offered and never runs on its own.
- The offer appears when the owner is away for 3 or more days, or when 5 or more soft tasks slipped.
- The offer shows a preview before it applies.
- Snooze moves soft tasks that were idle for 14 or more days.
- Apply clears old soft dates.
- Undo restores the state before apply in one tap.
- An offer expires after 48 hours.
- Dismiss hides the offer for 3 days.

## Invariants

- Every write runs the normalization step. Reason: the obligation fields and the commitment value must agree.
- A write never changes `hardDeadline` or `promisedTo` without a request that sets them. Reason: an obligation is an owner decision.
- Clean Slate uses the setting id `clean-slate`. Reason: the setting stores the offer state.

## Unverified names

These names come from the Spec delta. They are not in the base commit. Their code lands on the feature branches for items 9 to 13.

- `hardDeadline`, `promisedTo`, `commitment`, `normalizeObligationFields`, `COMMITMENT_VALUES`
- `src/lib/services/clean-slate.ts`, `CLEAN_SLATE_SETTING_ID`, `applyCleanSlate`, `undoCleanSlate`, `dismissCleanSlate`

## Open questions

- `src/routes/api/items/index.ts`: the base `POST` route uses the database default `active` status. The delta says the capture default is `idea`. The code does not state which default the API should use. Confirm before the commit default is finalized.
- `src/lib/ai/tools.ts:291`: `quickCaptureItem` defaults to type `task` and status `active`. The route `src/routes/api/inbox.ts:41-54` defaults to type `note` and status `inbox`. The code does not state which default owns capture.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
- `docs/decisions/2026-12-13-clean-slate-offered-not-automatic.md`
