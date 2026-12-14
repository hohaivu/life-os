# Reviews

The reviews domain records the owner's daily and weekly reflections and one North Star note. It records few fields. It has no chore list and no mood input.

## Terms

- **Review:** one row of the `Review` table. Its `type` is `daily`, `weekly`, or `monthly`.
- **Daily reflection:** a review of type `daily`. It records wins and notes.
- **Weekly reflection:** a review of type `weekly`. It records intentions and notes.
- **Intention:** one short statement of what the owner plans for the next week.
- **North Star:** one note that states what matters most to the owner now.
- **Legacy field:** `challenges`, `learnings`, `gratitude`, `mood`, or `energy`. Older reviews can hold these fields. The screen does not write them.
- **Preferences:** the owner settings. They are stored as JSON in the `Setting` row `prefs-<userId>`.

## Entry points

| Entry point                        | Code                                            | Purpose                                                                       |
| ---------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------- |
| Reviews screen                     | `src/components/life-os/views/reviews-view.tsx` | Writes, lists, and deletes reviews, and edits the North Star.                 |
| `GET /api/reviews`                 | `src/routes/api/reviews/index.ts`               | Returns up to 50 reviews, newest date first. Takes an optional `type` filter. |
| `POST /api/reviews`                | `src/routes/api/reviews/index.ts`               | Creates a review. Requires `type` and `date`.                                 |
| `PATCH /api/reviews/:id`           | `src/routes/api/reviews/$id.ts`                 | Updates review fields. The screen does not call it.                           |
| `DELETE /api/reviews/:id`          | `src/routes/api/reviews/$id.ts`                 | Deletes a review.                                                             |
| `GET` and `PATCH /api/preferences` | `src/routes/api/preferences.ts`                 | Read and save preferences, including `northStar`.                             |

### Client hooks

| Hook                                     | Request                                      | Effect                                                                                     |
| ---------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `useReviews(type?)`                      | `GET /api/reviews`, with `?type=` when given | Loads reviews. The screen passes its tab type, so the server filters before the row limit. |
| `useCreateReview`                        | `POST /api/reviews`                          | Refreshes the reviews and stats queries.                                                   |
| `useDeleteReview`                        | `DELETE /api/reviews/:id`                    | Refreshes the reviews query.                                                               |
| `useUpdateReview`                        | `PATCH /api/reviews/:id`                     | Refreshes the reviews query. The screen does not use it.                                   |
| `usePreferences`, `useUpdatePreferences` | `GET` and `PATCH /api/preferences`           | Load and save the North Star.                                                              |

## Data

### Review fields

| Field                                  | Type          | Rules                                                                                |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------------------ |
| `type`                                 | text          | `daily`, `weekly`, or `monthly`. Required on create.                                 |
| `date`                                 | date and time | Required on create.                                                                  |
| `status`                               | text          | `pending`, `in_progress`, or `completed`. The default is `completed`.                |
| `wins`                                 | text          | Optional. Used by daily reflections.                                                 |
| `notes`                                | text          | Optional.                                                                            |
| `priorities`                           | text          | Stores a JSON array of strings. The API returns it as an array. Used for intentions. |
| `challenges`, `learnings`, `gratitude` | text          | Optional. Legacy fields.                                                             |
| `mood`, `energy`                       | whole number  | Optional, from 0 to 10. Legacy fields.                                               |
| `weekStart`, `weekEnd`                 | date and time | Optional. The screen does not write them. Reason: not stated in the code.            |

## Flows

### Daily reflection

1. The owner opens **New reflection** on the Daily tab.
2. The form shows a wins field and a notes field.
3. **Save** stays disabled until the wins field or the notes field has text.
4. The screen sends `type`, `date`, `status` set to `completed`, `wins`, and `notes`.

### Weekly reflection

1. The owner opens **New reflection** on the Weekly tab.
2. The form shows three intention fields and a notes field. Intentions 2 and 3 are optional.
3. **Save** stays disabled until one intention has text.
4. The screen sends `type`, `date`, `status` set to `completed`, the non-blank intentions as `priorities`, and `notes`.

### This week card

- The card appears on the Weekly tab only.
- It shows the intentions of the newest weekly review, under the title "This week" and that review's week label.
- The card is hidden when the newest weekly review has no intentions.

### Review list

1. The list shows the reviews of the selected tab, newest first.
2. A collapsed card shows its title and one summary line. The summary is the first of wins, intentions, or notes that has text.
3. An expanded card shows wins, intentions, and each legacy field that has text. Then it shows notes.
4. Mood and energy appear as one line when either field has a value.
5. **Delete** removes the review and shows the message "Deleted".

### North Star

1. The screen shows the saved note as text, with an **Edit** button.
2. When no note exists, the screen opens the text field at once.
3. The text field allows up to 500 characters.
4. **Save** sends the trimmed text. **Cancel** discards the change.
5. Text typed while a save runs stays in the field. The editor closes after a save only when the text did not change.
6. When a save fails, the screen shows an error message and keeps the text.
7. **Edit** moves focus to the text field. **Cancel** and a successful save move focus back to **Edit**.

### Screen states

- While reviews load, the list shows three placeholder cards.
- When the selected tab has no reviews, the list shows an empty state with a button that opens the form.

## Contracts

- The daily form records wins and notes. It records no mood, energy, or checklist. Reason: fewer fields, no chores, neutral tone.
- The weekly form records intentions and notes. It shows at most three intentions. Reason: the form has three fields.
- The screen sends only non-blank intentions. Reason: not stated in the code.
- The server accepts any number of intentions, including none. Reason: not stated in the code.
- The server accepts `monthly` reviews. The screen shows only daily and weekly reviews. Reason: not stated in the code.
- The North Star holds one note of up to 500 characters. Reason: one note replaces multi-level goals and OKRs (objectives and key results), per the owner's report §2.5.
- The server trims the North Star before it saves. Reason: not stated in the code.
- The North Star is stored in preferences as `northStar`, with empty text as the default. Reason: one note needs no new table and no schema change.
- A weekly review shows the week label from `weekStart`, or from `date` when `weekStart` is not set. Reason: not stated in the code.
- The form prompts come from `REVIEW_PROMPTS` in `src/lib/constants.ts`. Reason: fewer fields, no chores, neutral tone.
- Weekly intentions are stored in `Review.priorities`. Reason: the field already exists, so the schema does not change.
- Legacy fields display when they hold a value. The code does not migrate or delete them. Reason: not stated in the code.

## Invariants

- The `Review` table schema does not change for this domain. Reason: the screen uses fields that already exist.
- `priorities` holds JSON array text or no value. Reason: the column is a text field.
- The screen sends at most three intentions, and each one is non-blank. Reason: the form has three fields and blank intentions are dropped.

## Not in this domain

- Monthly reflections have no screen.
- AI and MCP tools do not read the North Star.
- Review export and backup are in `docs/specs/data.md`.

## Related decisions

- None.
