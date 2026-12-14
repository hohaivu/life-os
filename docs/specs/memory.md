# Memory

The memory domain keeps long-term facts and patterns about the owner. The AI agent reads the memories it may use in each chat turn. The owner reviews, edits and deletes them in Settings.

## Terms

- **Memory:** one `UserMemory` row. Each row has one unique `key`.
- **Source:** where a memory came from. The values are `explicit`, `inferred` and `slip_event`.
- **Explicit memory:** a memory the owner stated directly, or an edit the owner saved.
- **Inferred memory:** a pattern the AI derived from recent chat or slipped tasks.
- **Slip event:** a slip reason that the owner chose for a task that did not finish.
- **Evidence count:** the number of observations of one key. A new memory starts at 1.
- **Observation:** one write of a key through `observeMemory`.
- **In use:** a memory that the AI may read. See the In-use rule.
- **Address form:** the Vietnamese pronouns that the AI uses for the owner and for itself.
- **Insight pass:** the daily job that writes inferred memories from recent data.

## Entry points

| Entry point                                            | Code                                               | Purpose                                                        |
| ------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------- |
| `observeMemory`, `updateMemoryByOwner`, `deleteMemory` | `src/lib/services/user-memory.ts`                  | Owns every write rule for memory rows.                         |
| `listPromptMemories`, `getAddressForm`                 | `src/lib/services/user-memory.ts`                  | Reads the memories the AI may use.                             |
| `runManagerAgent`, `buildSystemPrompt`                 | `src/lib/ai/agent.ts`                              | Loads in-use memories and the address form for each chat turn. |
| `getTodayContext`                                      | `src/lib/ai/tools.ts`                              | Gives the model the in-use memories.                           |
| `saveUserMemory`                                       | `src/lib/ai/tools.ts`                              | Chat tool that saves an explicit or inferred memory.           |
| `unstickMe`                                            | `src/lib/ai/focus-tools.ts`                        | Records a slip event for the chosen reason.                    |
| Slack `slip_reason` button                             | `src/routes/api/slack/interactions.ts`             | Records a slip event for the chosen reason.                    |
| `runMemoryInsights`                                    | `src/lib/services/memory-insights.ts`              | Runs the daily insight pass from the `morning` cron.           |
| `GET` and `POST /api/memories`                         | `src/routes/api/memories/index.ts`                 | Owner API: list memories and create one.                       |
| `PATCH` and `DELETE /api/memories/$id`                 | `src/routes/api/memories/$id.ts`                   | Owner API: edit or delete one memory.                          |
| Memory Inspector card                                  | `src/components/life-os/memory-inspector-card.tsx` | Settings card that shows and edits memories.                   |

## Data model

`UserMemory` has these fields.

| Field                    | Type                       | Meaning                                                                |
| ------------------------ | -------------------------- | ---------------------------------------------------------------------- |
| `key`                    | String, unique             | Identifies the memory. Writes find the row by this key.                |
| `category`               | String                     | Free text, such as `preference` or `slip_pattern`. No enum limits it.  |
| `value`                  | String                     | The memory text.                                                       |
| `confidence`             | Float, default `1.0`       | Written by `saveUserMemory`. The in-use rule does not read it.         |
| `evidenceCount`          | Int, default `1`           | The number of observations of the key.                                 |
| `source`                 | String, default `explicit` | One of `explicit`, `inferred` or `slip_event`.                         |
| `lastObservedAt`         | DateTime, default now      | The time of the last observation.                                      |
| `expiresAt`              | DateTime, nullable         | The time when the memory stops being used. Explicit memories use null. |
| `createdAt`, `updatedAt` | DateTime                   | Standard timestamps. `updatedAt` orders the memory lists.              |

- Reason for a string `source`: the schema follows the `Item.commitment` string convention.
- Reason for `confidence` staying: not stated in the code.

### Migration

The migration `prisma/migrations/20261213100000_user_memory_evidence/migration.sql` adds the four new columns. It then backfills existing rows:

1. `lastObservedAt` takes the value of `updatedAt`.
2. Rows with category `slip_pattern` get source `slip_event`. They expire 90 days after `updatedAt`.
3. All other rows stay `explicit` and never expire.

The migration deletes no row. It does not change `key`, `value` or `category`.

## Write rules

Only `src/lib/services/user-memory.ts` writes memory rows. Backup restore is the one exception. See `docs/specs/data.md`.

### observeMemory

`observeMemory` writes one observation of a key. It works in these steps.

1. It trims `key`, `category` and `value`.
2. A non-explicit observation updates a row that is not explicit. The update checks the source in the same write.
3. When step 2 changes no row, it runs one upsert on the key. The upsert creates the row with evidence count 1, or adds 1 to the evidence count.
4. For an explicit row, a non-explicit observation only adds 1 to the evidence count. It keeps the value, category, source and expiry. An explicit observation also sets the value, category, source and expiry.
5. Every observation sets `lastObservedAt` to the observation time.

Steps 2 and 3 each run as one database write. Two first writes for one key both count. Reason: the code comment says overlapping first saves count as two observations.

Expiry rule: an explicit memory has no expiry. Any other memory expires 90 days after its last observation.

- Reason for step 4: the code comment says explicit wins. Reason beyond that: not stated in the code.
- Reason for 90 days: not stated in the code.

### updateMemoryByOwner

- The owner edit sets source `explicit`, clears `expiresAt` and sets `lastObservedAt` to now.
- The function returns null when no row has the id.
- Reason: not stated in the code.

### deleteMemory

`deleteMemory` deletes one row by id. It returns false when no row has the id.

### deleteExpiredMemories

`deleteExpiredMemories` deletes rows where `expiresAt` is before the given time. Rows with null `expiresAt` are never deleted.

## In-use rule

`isMemoryInUse` decides whether the AI may read a memory. It checks these rules in order.

1. A memory with `expiresAt` at or before now is not in use.
2. An explicit memory is in use.
3. Any other memory is in use when its evidence count is 3 or more.

Reason: the code comment says short data series have low statistical power. A non-explicit memory needs repeated evidence.

Trade-off: an inferred pattern reaches the AI only after its third observation.

## Prompt memories

`listPromptMemories` loads the memories for the AI.

1. It reads the 100 newest rows by `updatedAt`.
2. It keeps only the rows that are in use.
3. It returns at most 25 rows.

`runManagerAgent` and `getTodayContext` both call it. The code comment says the in-memory filter is fine for one user. The same comment says to filter in SQL when the table grows past a few hundred rows.

### Agent prompt

- `buildSystemPrompt` lists each memory as `- [category] key: value`.
- With no memory, the prompt says that no long-term memory exists.
- The persona line uses the address form. See Address form.
- A prompt rule says the AI never states a personal pattern from one or two observations.

## Address form

- The key is `address_form`. The constant `ADDRESS_FORM_KEY` lives in `src/lib/constants.ts`.
- Reason for the constant's place: the client imports it, and the service imports the database client.
- The default value is `mình – bạn`. `DEFAULT_ADDRESS_FORM` holds it.
- The owner sets the value in the Memory Inspector. The chat tool can also set it with `saveUserMemory`.
- `runManagerAgent` reads the address form with `loadPromptAddressForm`. It looks up the `address_form` row by key, outside the 25-row prompt limit. It uses the row only when the row is in use. Otherwise it uses the default.
- Reason for the key lookup: the code comment says the address form must never fall outside the prompt memory limit.
- `GET /api/memories` takes the address form from all rows. See Open questions.

## Slip memories

- The Slack `slip_reason` button and `unstickMe` write the same kind of memory.
- The key is `slip:<reason>`. The category is `slip_pattern`. The source is `slip_event`.
- The value is the label of the reason. An unknown reason uses its raw code.
- The old single key `recent_slip_reason` is no longer written. Reason: not stated in the code.

## Chat memory saves

`saveUserMemory` saves one memory from the chat.

- The `source` input is optional. The default is `explicit`.
- The other allowed value is `inferred`.
- The tool returns the id, category, key, value, source and evidence count.
- The tool description tells the model to use `explicit` only for facts the user stated directly.
- The tool checks key, category and value with a minimum length of 1 and the limits 120, 60 and 1000 characters. It does not trim before the check. Reason: the code comment says the validation contract predates the trimming owner API.
- The tool then calls `observeMemory`, so the write rules apply. `observeMemory` trims the values on write.

## Insight pass

The insight pass runs once a day. It reads recent data and writes inferred memories. The `morning` cron starts it in the background.

1. The `morning` cron starts the pass in the background. The HTTP response does not wait for it.
2. The pass takes the lock `memory` for the day. A second call on the same day skips the pass.
3. The pass deletes memories whose `expiresAt` is before now. It keeps rows with a null or equal `expiresAt`.
4. It reads user chat messages created in the last 24 hours. It keeps at most 60 messages, and each message keeps 500 characters.
5. It reads at most 20 items with a slip reason and an `updatedAt` in the last 24 hours. A rename of an item with an older reason also qualifies. Reason: not stated in the code.
6. With no message and no slipped item, the pass stops with `no_new_data`.
7. It resolves the cheap model tier. When AI is not configured, it stops with `ai_not_configured`.
8. It reads up to 50 memories that are not expired, newest first. Their keys let the model reuse them.
9. It makes one structured-output call with a 30 second timeout and no SDK retries. Reason: the code comment says the daily lock allows one model request a day.
10. It keeps the first 5 entries of the response. It cuts each key to 120 characters, each category to 60 and each value to 300. It lowercases each key and turns other characters into `_`.
11. It skips an entry with an empty field, the `address_form` key, a `slip:` key, or a key that an earlier entry already used.
12. It writes each kept entry as an inferred observation through `observeMemory`.

The pass returns `ok` with the insight count and the expired count, or `skipped` with the reason and the expired count. The `morning` HTTP response does not contain this result. The route logs it with `console.info` as `[cron] memory insights`.

- The pass uses the cheap model tier. See `docs/specs/assistant.md`, Model tier. Reason: not stated in the code.
- The pass runs once a day inside the `morning` cron. See `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`.
- The schema has no length limits. The code comment says Anthropic structured output rejects them. The code applies the limits instead.
- Timing trade-off: the pass runs with the morning cron, so its start can differ from 07:30 local time by up to 59 minutes. The run is not a guarantee of punctual delivery.

### Insight pass failures

- A thrown error is caught and logged as `[cron] memory insights failed` with `{code: "memory_insights_failed"}`. It adds the numeric `status` when the provider returned one.
- Reason for the fixed log fields: the code comment says provider errors carry the request body, which holds owner messages and memories. The log never contains the raw error.
- The briefing continues. Reason: the pass runs in the background, so its errors never reach the briefing.
- The lock is taken before the pass runs. A failed pass keeps the day locked, so that day's window is lost. Reason: not stated in the code.
- On Vercel, the background task runs under `waitUntil`, which keeps it alive after the response. Off Vercel, the task runs detached. Reason: the code comment in `src/lib/background.ts` describes both modes.
- A platform time limit can stop the task. The day stays locked in that case.

## Owner API

All routes accept only a session. They reject API tokens with 401. Reason for session only: not stated in the code.

| Route                      | Input                           | Result                                                        |
| -------------------------- | ------------------------------- | ------------------------------------------------------------- |
| `GET /api/memories`        | None.                           | `memories` for every row, and `addressForm`.                  |
| `POST /api/memories`       | `key`, `category` and `value`.  | Status 201 with the memory. The source is `explicit`.         |
| `PATCH /api/memories/$id`  | `value` or `category`, or both. | The memory. The row becomes explicit. Unknown id returns 404. |
| `DELETE /api/memories/$id` | None.                           | `{deleted: true}`. Unknown id returns 404.                    |

- Input rules: `createMemorySchema` trims each field, then needs a key of 1 to 120 characters, a category of 1 to 60 and a value of 1 to 1000. Reason: not stated in the code.
- Input rules: `updateMemorySchema` takes an optional value or category. It needs at least one of them. Reason: not stated in the code.
- `PATCH` sets the row to explicit and clears its expiry. Reason: not stated in the code.
- Reason for 404 on an unknown id: not stated in the code.
- Each row returned by the API has every `UserMemory` field and `inUse`. Reason: not stated in the code.

## Memory Inspector

`MemoryInspectorCard` shows the memories in Settings. The section is titled "Trí nhớ của AI". It sits after "AI Features" in `src/components/life-os/views/settings-view.tsx`.

- The card reads all memories and the address form with `useMemories`.
- The card shows every memory except the `address_form` row.
- Rows group by source: explicit memories, inferred memories and slip events. An empty group is hidden. Reason: not stated in the code.

### Row metadata

Each row shows the value, one metadata line and a usage badge. The metadata line starts with the category.

| Row source             | Metadata after the category                                                           | Reason                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Explicit               | `nhớ từ dd/MM`, the date of the last observation. No evidence count and no expiry.    | Explicit rows never expire. Reason for no count: not stated in the code. |
| Inferred or slip event | `đã thấy N lần`, the evidence count. `hết hạn dd/MM` only when the row has an expiry. | Reason: not stated in the code.                                          |

- Category labels exist for `preference`, `habit`, `slip_pattern`, `energy` and `constraint`. Other categories show as written. Reason: the code comment says categories are free text written by the AI.
- The badge reads `AI đang dùng` when the row is in use. Otherwise it reads `Chưa dùng — cần thêm quan sát`, which also covers an expired row. Reason: the in-use rule decides the badge.

### Editing

- Edit changes the value and the category. Both are free text. Save needs a non-empty value and category. Reason: not stated in the code.
- Edit sets the row to explicit on the server. See `updateMemoryByOwner` in Write rules.
- Only one editor is open at a time. A save that finishes late does not close an editor opened after it. Reason: the code comment says so.
- Other Edit buttons stay enabled while a save is pending. Reason: not stated in the code.
- Delete asks for a confirm first. Cancel sends no request. Reason: not stated in the code.
- The address form edit changes only the value. It sends POST when no `address_form` row exists. Otherwise it sends PATCH. Reason: not stated in the code.
- A failed save shows an error toast and keeps the previous value. Reason: not stated in the code.

Hooks: `useMemories`, `useCreateMemory`, `useUpdateMemory` and `useDeleteMemory` live in `src/lib/hooks.ts`. Each mutation invalidates the query key `qk.memories`.

## Invariants

- Only `user-memory.ts` writes memory rows, except backup restore. Reason: one service owns the write rules.
- An explicit memory never expires. Reason: not stated in the code.
- An inferred or slip observation never changes an explicit memory's value, category, source or expiry. Reason: the code comment says explicit wins.
- A non-explicit write checks the source inside the database write, so an owner edit that lands first wins. Reason: the code comment says the check keeps an owner edit racing the write.
- The insight pass never writes the `address_form` key or a `slip:` key. Reason: the code comment says the chat tool and the unstick flow own those keys.
- A memory below 3 observations is not in use unless it is explicit. Reason: see the In-use rule.
- The AI reads at most 25 memories per chat turn from the prompt list. The address form is read separately by key. Reason: the code sets the 25-row limit. The code comment says the address form must not fall outside it.

## Open questions

- `src/lib/ai/tools.ts:478-486`: `saveUserMemory` accepts `source: "inferred"` for any key, including `address_form`. One inferred address form is then not in use, so the AI uses the default. The code does not state whether this is intended.
- `src/routes/api/memories/index.ts:21`: `GET /api/memories` takes the address form from all rows. The agent reads it only when the row is in use (`src/lib/ai/agent.ts:173`). The card can show a form that the AI does not use. The code does not state whether this is intended.
- `src/lib/services/user-memory.ts:45-57`: when a non-explicit write finds no non-explicit row, a second write can run before the upsert. The upsert then adds only evidence, and this observation's own value is not written. Explicit wins is still kept. The code does not state whether this window is accepted.
- `src/lib/services/user-memory.ts`: the tool check in `src/lib/ai/tools.ts:480-486` does not trim, but `observeMemory` trims on write. A value of only spaces passes the check and saves as an empty value. The code does not state whether this is intended.
- `src/lib/services/memory-insights.ts:22`: the insight pass asks for categories such as `timing`, `blocker` and `start`. The Inspector labels cover only the five categories above, so these rows show the raw words.
- `src/lib/services/memory-insights.ts:24-30`: `normalizeKey` replaces every character outside `a-z`, `0-9` and `:` with `_`. A Vietnamese key loses its accents, so `thói quen` becomes `th_i_quen`. The code comment does not state whether this is intended.
- `src/lib/services/memory-insights.ts`: the code does not check that a returned key matches an existing key. The prompt asks the model to reuse keys only.

## Related decisions

- `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`
- `docs/decisions/2026-12-13-reminders-morning-digest.md`
