# Items

The items domain stores tasks, notes, ideas, and other personal records in the `Item` table. It also holds the commitment state, the real deadline, the promise, and the Clean Slate offer.

## Terms

- **Commitment:** the owner's stance on an item. It has four values: `idea`, `want`, `commit`, and `scheduled`.
- **Hard deadline:** a real deadline that the system does not move. The column is `hardDeadline`.
- **Promised to:** the person that the owner promised the item to. The column is `promisedTo`.
- **Obligation:** an item with a hard deadline or a promise.
- **Soft date:** the `dueDate` of an item that is not an obligation.
- **Clean Slate:** a one-time offer that moves old soft dates. See `docs/decisions/2026-12-13-clean-slate-offered-not-automatic.md`.

## Entry points

| Entry point                             | Code                                         | Purpose                                                               |
| --------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------- |
| `GET` and `POST /api/items`             | `src/routes/api/items/index.ts`              | Lists and creates items.                                              |
| `GET`, `PATCH`, `DELETE /api/items/:id` | `src/routes/api/items/$id/index.ts`          | Reads, changes, and deletes one item.                                 |
| `GET` and `POST /api/inbox`             | `src/routes/api/inbox.ts`                    | Lists the inbox and captures an idea.                                 |
| Quick Capture                           | `src/components/life-os/quick-capture.tsx`   | Saves an idea or commits an item from the owner's input.              |
| Quick Capture tool                      | `src/lib/ai/tools.ts` (`quickCaptureItem`)   | Lets the assistant capture an item.                                   |
| Obligation chips                        | `src/components/life-os/obligation-chip.tsx` | Shows the real deadline and the promise on an item.                   |
| Clean Slate service                     | `src/lib/services/clean-slate.ts`            | Computes, applies, undoes, and dismisses the offer.                   |
| Clean Slate routes                      | `src/routes/api/clean-slate.ts`              | Serves the preview and the apply, undo, and dismiss actions.          |
| Backlog bankruptcy tool                 | `src/lib/ai/focus-tools.ts`                  | AI and MCP preview, apply, and undo over Clean Slate with `idleDays`. |

## Commitment states

Each item has one commitment value. The item write path normalizes the value and the obligation fields.

Reason: the owner states that a quick capture is an idea until the owner decides otherwise.

| Value       | Meaning                                                          |
| ----------- | ---------------------------------------------------------------- |
| `idea`      | The owner captured the item. The owner has not decided to do it. |
| `want`      | The owner wants to do the item. No commitment is made.           |
| `commit`    | The owner commits to do the item.                                |
| `scheduled` | The owner commits and sets a date or time block.                 |

The defaults and activation rules differ by path:

- `POST /api/inbox` defaults to `idea`.
- `quickCaptureItem` defaults to `idea`, or to `commit` when `status` is `active` and `commitment` is omitted.
- `POST /api/items` defaults to `commit` when the body omits `commitment`.
- Activating an `idea` item (`status: "active"`) promotes `commitment` to `commit` when the request omits `commitment`.
- An explicit `commitment` in the request always stays as sent.
- Activating a `want`, `commit`, or `scheduled` item leaves its commitment unchanged.

Reason: the inbox captures thoughts, and activating an idea commits the owner to act on it so next-task can suggest it.

## Obligation fields

- `hardDeadline` is a boolean with default `false`.
- `promisedTo` is optional text with at most 120 characters.
- `normalizeObligationFields` runs on every write path. It clears both fields when the commitment is `idea` or `want`.
- When `status` is `active` on an `idea` item and `commitment` is omitted, `normalizeObligationFields` promotes the item to `commit` before it checks the obligation fields.
- On a committed item, the function trims `promisedTo` and stores a blank value as `null`.

Reason: an idea or a want cannot carry an obligation, so the rule keeps the states consistent.

## All-day calendar events

- `allDay` is a boolean with default `false`.
- The Google Calendar sync (`src/lib/calendar/google-sync.ts`) sets `allDay` to `true` when the Google event has a date-only start (`start.date` and no `start.dateTime`). The sync writes the start and end of such an event at UTC midnight.
- Next-task free-time math ignores an item with `allDay` set. See the Calendar rules in `docs/specs/assistant.md`.
- The migration `20261214000300_item_all_day` sets `allDay` to `true` one time on rows that the sync wrote before the column existed. A row gets the value when `externalEventId` is set, `timeBlockStart` and `timeBlockEnd` are both exactly UTC midnight, and `timeBlockEnd` is after `timeBlockStart`.

Reason: an all-day event (a birthday, a holiday, out of office) is a marker, not busy time. Reason for the backfill: the sync does not write an event again when its etag is the same, so old rows do not get the value from the sync.

Known limit: the backfill also marks a timed Google event that runs exactly from one UTC midnight to a later UTC midnight. Free-time math then ignores that event.

## Real deadline rules

- The system does not move or shelve an item with `hardDeadline` set to `true` on its own.
- Clean Slate never changes an obligation. It keeps each one in the `keep` list.
- The assistant asks the owner before it moves or shelves an obligation. See `docs/specs/assistant.md`.
- A reschedule proposal shows the obligation flags before the owner confirms it.

Reason: the owner states that real deadlines stay fixed until the owner decides to move them.

## Face-safe display rules

Face-safe means the UI does not judge the owner for lateness. The rules apply to the components that item 11 changed:

- `src/components/life-os/follow-up-due.tsx`
- `src/components/life-os/clean-slate-card.tsx`
- `src/components/life-os/obligation-chip.tsx`
- `src/components/life-os/next-task-card.tsx`

These components do not show the words overdue or days ago. They do not show a backlog count.

- The components show the date and the next step. Reason: the owner wants the next action to stay clear.
- `dateColor` in `src/lib/dates.ts` returns the foreground color for a date due today, and the muted color for other dates. It does not return a warning color for a past date.
- `smartDate` in `src/lib/dates.ts` returns a neutral label such as "Today", "Tomorrow", "Yesterday", a weekday, "In N days", or a month and day. Reason: the owner asked for neutral wording.

## Letting go of a goal

A goal is an item with type `goal`. The owner can let go of a goal without a reason. Letting go archives the goal. Nothing is deleted.

- `GoalDropAction` in `src/components/life-os/goal-drop-action.tsx` shows the action in the goal detail sheet. It appears only for goals.
- On an active goal, "Buông mục tiêu này" opens a confirm dialog with face-saving copy. Confirm sets `status: "archived"`.
- On an archived goal, "Theo đuổi lại" sets `status: "active"`. The owner can return to a goal at any time.
- The AI `manageItem` in `src/lib/ai/item-tools.ts` archives a goal on request. It does not ask why. It says the goal can come back at any time, and it never calls the goal a failure.
- Invariant: dropping a goal uses the same archived state as any other archived item. No separate "dropped" status exists.
  - Reason: report §4.3-§4.4 (face-saving, the right to drop a goal, easy return).

## Chips

`ObligationChips` in `src/components/life-os/obligation-chip.tsx` renders these chips:

| Condition                                                                       | Text                      | Style                       |
| ------------------------------------------------------------------------------- | ------------------------- | --------------------------- |
| `hardDeadline` is `true` and the item has a date                                | `Hạn thật · dd/MM`        | Real                        |
| `hardDeadline` is `true` and the date is a past day                             | `Đã qua hạn thật · dd/MM` | Past                        |
| `hardDeadline` is `true` and the item has no date                               | `Hạn thật`                | Real                        |
| `hardDeadline` is `false`, the item has a date, and the caller shows soft dates | `Dự kiến dd/MM`           | Soft, or past on a past day |
| `promisedTo` has a non-blank value                                              | `Hứa với <name>`          | Promised                    |

- A chip does not show the commitment value.
- A chip does not use a rose, amber, or orange style for lateness.

Reason: the owner needs to see the real deadline and the person, not the state label.

## Quick Capture flow

Quick Capture has two modes: idea and commit.

Idea mode:

1. The owner types a title and presses Enter.
2. The app sends `POST /api/inbox` with `commitment: "idea"` and the title.
3. The server stores the item with status `inbox`.

Commit mode:

1. The owner presses Cmd/Ctrl+Enter or selects "Cam kết…" in idea mode.
2. The owner sets an optional date, the promised person, and the hard deadline switch.
3. The owner presses Enter or selects "Lưu cam kết".
4. The app sends `POST /api/items` with `commitment: "commit"`, `status: "active"`, the optional fields, and `type` `task`.

Reason: the owner states that committing is a separate and explicit action.

- "Quay lại ý tưởng" returns to idea mode.
- "Chi tiết hơn →" opens the item editor with the same draft.

## Clean Slate

Clean Slate is offered. It never runs on its own. The owner taps the apply action after the preview.

Reason: the owner chose an offer with preview and undo, not an automatic change.

### Offer

The offer appears when both conditions hold:

- The owner is away for 3 or more days, or 5 or more soft tasks are candidates to move.
- The owner did not dismiss the offer in the last 3 days.

The offer also needs at least one candidate. The owner's last activity comes from item creation, item completion, a habit log, or a user chat message. It does not come from `updatedAt`.

### What apply changes

- It snoozes a soft task when the task has been idle for `idleDays` days or more and its soft date is empty or past.
- `idleDays` defaults to 14. The default is `DEFAULT_IDLE_DAYS` in `src/lib/services/clean-slate.ts`.
- It clears the soft date of another soft task with a past date.
- It sets a pending action to `expired` when the action passed its `expiresAt`, or when the action is older than 48 hours.

Apply checks each submitted id again inside one transaction. It skips an id that no longer qualifies.

### What Clean Slate never changes

- It never changes an obligation.
- It never changes a recurring task.
- It never deletes an item.

### Undo

- Undo restores an item status only when the item is still `snoozed`.
- Undo restores a soft date only when the field is still empty.
- Undo restores an expired action to `pending`.
- A second undo does nothing.

Reason: undo keeps any later edit the owner made after apply.

### Idle threshold

- `idleDays` is an option on `classifyCleanSlateCandidates`, `loadCleanSlateSnapshot`, `getCleanSlatePreview`, and `applyCleanSlate` in `src/lib/services/clean-slate.ts`.
- The web Clean Slate route and card pass no option. They always use the default of 14 days.
- The offer rules do not change with `idleDays`.

### Backlog bankruptcy tool

- `declareBacklogBankruptcy` (`src/lib/ai/focus-tools.ts`) exposes Clean Slate to AI and MCP clients.
- Its actions are `preview`, `apply`, and `undo`. Preview writes nothing.
- Its `idleDays` is an integer from 7 to 90. It defaults to 14.
- Apply changes every current candidate. It snoozes tasks and never archives them, so undo can restore them.
- Undo uses the same single undo slot as the web card. It reverts whichever apply ran last.
- Obligations and recurring tasks never change. The tool follows the same rules as Clean Slate.
- The tool is `MUTATE`. Read tokens do not see it.

### Dismiss

- Dismiss stores a dismiss time in the setting.
- Dismiss changes no item.
- The offer stays hidden for 3 days after dismiss.

## Invariants

- Every item write runs `normalizeObligationFields`. Reason: the obligation fields and the commitment must agree.
- An idea or a want never stores `hardDeadline` or `promisedTo`. Reason: an obligation needs a commitment.
- A write changes `hardDeadline` or `promisedTo` only when the request sets them. Reason: an obligation changes only by an owner decision.
- Clean Slate state lives in the setting id `clean-slate`. Reason: the offer state needs no new table.
- Writing `status: "active"` without an explicit `commitment` promotes an `idea` item to `commit`, and keeps any explicit `commitment` as sent. Reason: activating an inbox idea moves it into committed work without overriding explicit choices.

## Open questions

- The `getTodayContext` text in `src/lib/ai/tools.ts` uses the word overdue. This is model-facing text, not a UI component. Confirm whether the face-safe rule covers model-facing text.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
- `docs/decisions/2026-12-13-clean-slate-offered-not-automatic.md`
