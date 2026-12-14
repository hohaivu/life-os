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

| Entry point                                                  | Code                                                     | Purpose                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------- |
| `observeMemory`, `updateMemoryByOwner`, `deleteMemory`      | `src/lib/services/user-memory.ts`                        | Owns every write rule for memory rows.                        |
| `listPromptMemories`, `getAddressForm`                       | `src/lib/services/user-memory.ts`                        | Reads the memories the AI may use.                            |
| `runManagerAgent`, `buildSystemPrompt`                       | `src/lib/ai/agent.ts`                                    | Loads in-use memories and the address form for each chat turn. |
| `getTodayContext`                                            | `src/lib/ai/tools.ts`                                    | Gives the model the in-use memories.                          |
| `saveUserMemory`                                             | `src/lib/ai/tools.ts`                                    | Chat tool that saves an explicit or inferred memory.          |
| `unstickMe`                                                  | `src/lib/ai/focus-tools.ts`                              | Records a slip event for the chosen reason.                   |
| Slack `slip_reason` button                                   | `src/routes/api/slack/interactions.ts`                   | Records a slip event for the chosen reason.                   |
| `runMemoryInsights`                                          | `src/lib/services/memory-insights.ts`                    | Runs the daily insight pass from the `morning` cron.          |
| `GET` and `POST /api/memories`                               | `src/routes/api/memories/index.ts`                       | Owner API: list memories and create one.                      |
| `PATCH` and `DELETE /api/memories/$id`                       | `src/routes/api/memories/$id.ts`                         | Owner API: edit or delete one memory.                         |
| Memory Inspector card                                        | `src/components/life-os/memory-inspector-card.tsx`       | Settings card that shows and edits memories.                  |

## Data model

`UserMemory` has these fields.

| Field            | Type                  | Meaning                                                                            |
| ---------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `key`            | String, unique        | Identifies the memory. Writes find the row by this key.                            |
| `category`       | String                | Free text, such as `preference` or `slip_pattern`. No enum limits it.              |
| `value`          | String                | The memory text.                                                                   |
| `confidence`     | Float, default `1.0`  | Written by `saveUserMemory`. The in-use rule does not read it.                     |
| `evidenceCount`  | Int, default `1`      | The number of observations of the key.                                             |
| `source`         | String, default `explicit` | One of `explicit`, `inferred` or `slip_event`.                             |
| `lastObservedAt` | DateTime, default now | The time of the last observation.                                                  |
| `expiresAt`      | DateTime, nullable    | The time when the memory stops being used. Explicit memories use null.             |
| `createdAt`, `updatedAt` | DateTime      | Standard timestamps. `updatedAt` orders the memory lists.                          |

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
2. When no row has the key, it creates the row with evidence count 1.
3. When the row is explicit and the observation is not, it adds 1 to the evidence count. It keeps the value, category, source and expiry.
4. Otherwise, it updates the value, category, source and confidence (when given). It adds 1 to the evidence count.
5. Every observation sets `lastObservedAt` to the observation time.

Expiry rule: an explicit memory has no expiry. Any other memory expires 90 days after its last observation.

- Reason for step 3: the code comment says explicit wins. Reason beyond that: not stated in the code.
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
- `runManagerAgent` reads the address form from the in-use memories.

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

## Insight pass

The insight pass runs once a day. It reads recent data and writes inferred memories.

1. The `morning` cron takes the lock `memory` for the day. A second call on the same day skips the pass.
2. The pass deletes expired memories.
3. It reads user chat messages from the last 24 hours. It keeps at most 60 messages, and each message keeps 500 characters.
4. It reads at most 20 items with a slip reason that changed in the last 24 hours.
5. With no message and no slip, the pass stops with `no_new_data`.
6. It resolves the cheap model tier. When AI is not configured, it stops with `ai_not_configured`.
7. It reads up to 50 existing memories, so the model can reuse their keys.
8. It makes one structured-output call with a 30 second timeout.
9. It keeps the first 5 insights. It skips an insight with an empty field, the `address_form` key or a `slip:` key.
10. It writes each kept insight as an inferred observation.

The pass returns `ok` with the insight count and the expired count.

- The pass uses the cheap model tier. See `docs/specs/assistant.md`, Model tier. Reason: not stated in the code.
- The pass runs once a day inside the `morning` cron. See `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`.
- The schema has no length limits. The code comment says Anthropic structured output rejects them. The code applies the limits instead.

### Insight pass failures

- A thrown error is logged. The `memoryInsights` result becomes `{error: "memory_insights_failed"}`. The briefing continues.
- The lock is taken before the pass runs. A failed pass keeps the day locked, so that day's window is lost.

## Owner API

All routes accept only a session. They reject API tokens with 401. Reason for session only: not stated in the code.

| Route                    | Input                                      | Result                                                        |
| ------------------------ | ------------------------------------------ | ------------------------------------------------------------- |
| `GET /api/memories`      | None.                                      | `memories` for every row, and `addressForm`.                  |
| `POST /api/memories`     | `key`, `category` and `value`.             | Status 201 with the memory. The source is `explicit`.         |
| `PATCH /api/memories/$id`| `value` or `category`, or both.            | The memory. The row becomes explicit. Unknown id returns 404. |
| `DELETE /api/memories/$id` | None.                                    | `{deleted: true}`. Unknown id returns 404.                    |

- Input rules: `createMemorySchema` needs a key of 1 to 120 characters, a category of 1 to 60 and a value of 1 to 1000. Each field is trimmed.
- Input rules: `updateMemorySchema` takes an optional value or category. It needs at least one of them.
- Reason for 404 on an unknown id: a missing row must not look deleted.
- Each row returned by the API has every `UserMemory` field and `inUse`.

## Memory Inspector

`MemoryInspectorCard` shows the memories in Settings. The section is titled "Trí nhớ của AI". It sits after "AI Features" in `src/components/life-os/views/settings-view.tsx`.

- The card reads all memories and the address form with `useMemories`.
- The card shows every memory except the `address_form` row.
- Rows group by source: explicit memories, inferred memories and slip events. An empty group is hidden.
- Each row shows whether the AI uses it. A row that is not in use says that more observations are needed, also when it has expired.
- Edit changes the value and the category. The row becomes explicit.
- Delete asks for a confirm first. Cancel sends no request.
- The address form edit sends POST when no `address_form` row exists. Otherwise it sends PATCH.
- A failed save shows an error toast and keeps the previous value.

Hooks: `useMemories`, `useCreateMemory`, `useUpdateMemory` and `useDeleteMemory` live in `src/lib/hooks.ts`. Each mutation invalidates the query key `qk.memories`.

## Invariants

- Only `user-memory.ts` writes memory rows, except backup restore. Reason: one service owns the write rules.
- An explicit memory never expires. Reason: not stated in the code.
- An inferred or slip observation never changes an explicit memory's value, category, source or expiry. Reason: not stated in the code.
- The insight pass never writes the `address_form` key or a `slip:` key. Reason: the chat tool and the slip flow own those keys.
- A memory below 3 observations is not in use unless it is explicit. Reason: see the In-use rule.
- The AI reads at most 25 memories per chat turn. Reason: the code sets this limit.

## Open questions

- `src/lib/ai/tools.ts:478-486`: `saveUserMemory` accepts `source: "inferred"` for any key, including `address_form`. One inferred address form is then not in use, so the AI uses the default. The code does not state whether this is intended.
- `src/routes/api/memories/index.ts:21` and `src/lib/ai/agent.ts:217`: `GET /api/memories` takes the address form from all rows. The agent takes it from in-use rows only. The card can show a form that the AI does not use.
- `src/lib/services/user-memory.ts:42-58`: `observeMemory` reads, then writes. Two first writes for one new key can both create a row. The second write fails on the unique `key`. The code does not handle this. The likelihood is low for one owner.
- `src/lib/services/memory-insights.ts:24-30`: `normalizeKey` replaces every character outside `a-z`, `0-9` and `:` with `_`. A Vietnamese key loses its accents, so `thói quen` becomes `th_i_quen`. The code comment does not state whether this is intended.
- `src/lib/services/memory-insights.ts`: the code does not check that a returned key matches an existing key. The prompt asks the model to reuse keys only.

## Related decisions

- `docs/decisions/2026-12-13-memory-insights-in-morning-cron.md`
- `docs/decisions/2026-12-13-reminders-morning-digest.md`
