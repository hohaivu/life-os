# Assistant

The assistant domain runs the AI manager agent. It reads the owner's data, answers in chat, and proposes changes that the owner confirms. It also gives the owner one next task and one first step for a stuck task.

## Terms

- **Manager agent:** the chat agent that calls tools. Code: `src/lib/ai/agent.ts`.
- **Immediate tool:** a tool that changes data at once.
- **Proposal tool:** a tool that creates a pending action. The owner confirms or rejects it.
- **Pending action:** a stored proposal with status `pending`.
- **Main task:** the one task the owner should start now.
- **Light task:** one short task the owner can do with low energy.
- **Obligation:** an item with `hardDeadline` set to `true` or a non-blank `promisedTo`.
- **Free minutes:** the minutes until the next calendar event today. It is `0` inside an event and `null` when no event is left.
- **Check-in energy:** the energy of today's newest check-in. See `docs/specs/check-in.md`.
- **Intent tool:** a tool that saves what the user reports in one call. Examples are `triageChaos` and `logFrictionless`.
- **MCP:** the Model Context Protocol server. It exposes the manager tools to outside clients.

## Entry points

| Entry point                                     | Code                            | Purpose                                                                |
| ----------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| `runManagerAgent`                               | `src/lib/ai/agent.ts`           | Runs one chat turn.                                                    |
| `buildManagerTools`                             | `src/lib/ai/tools.ts`           | Builds the tool set for the agent.                                     |
| `buildFocusTools`                               | `src/lib/ai/focus-tools.ts`     | Builds `suggestNextTask`, `unstickMe`, and `declareBacklogBankruptcy`. |
| `buildCaptureTools`                             | `src/lib/ai/capture-tools.ts`   | Builds `triageChaos` and `logFrictionless`.                            |
| `pickMainAndLight` and `loadNextTaskCandidates` | `src/lib/services/next-task.ts` | Pick the main task and the light task from stored items.               |
| `computeFreeMinutes` and `loadFreeMinutes`      | `src/lib/services/next-task.ts` | Read today's events and compute the free minutes.                      |
| MCP server                                      | `src/lib/mcp/server.ts`         | Exposes tools, resources, and prompts.                                 |
| `GET /api/next-task`                            | `src/routes/api/next-task.ts`   | Returns the main task and the light task for the dashboard.            |

## Chat turn flow

1. The agent loads the owner preferences.
2. The agent loads the last 12 chat messages.
3. The agent loads up to 25 user memories.
4. The agent saves the user message.
5. The model runs with at most 5 steps.
6. The agent saves the assistant message with its tool calls.

Reason: the 5-step limit caps the cost of one chat turn. The code does not state a reason for the exact number.

## Tool classes

- Immediate tools include `quickCaptureItem`, `manageHabit`, `toggleHabit`, `manageJournal`, `manageSymptom`, `manageContact`, `manageTask`, `completeTask`, `manageItem`, `manageProject`, `logFinanceTransaction`, `manageCoolingOffCart`, `suggestNextTask`, `unstickMe`, `saveUserMemory`, `triageChaos`, `logFrictionless`, `declareBacklogBankruptcy`, and `logPractice`.
- `logPractice` also runs over MCP. It saves one practice line. See `docs/specs/habits.md`, Practice line.
- `recallLearning` is a read-only tool. It changes no data. See Recall.
- Proposal tools include `proposeGoalDecomposition`, `proposeDailyTimeBlocks`, `proposeGuiltFreeReschedule`, and `proposeBudgetUpdate`.
- A proposal tool never changes data. It creates a pending action.

Reason: the owner confirms each change that the assistant proposes.

## Next task

`suggestNextTask` and `GET /api/next-task` use the same picker, `pickMainAndLight`.

### Candidates

- The loader reads only items with type `task`, status `active`, and commitment `commit` or `scheduled`.
- The loader reads at most 100 candidates.
- Ideas and wants never become candidates.

Reason: the owner wants the next task to come from work the owner committed to.

### Main task ranking

The picker sorts candidates in this order:

1. An obligation due today.
2. An item due today or earlier.
3. Higher `priority` first.
4. Earlier `dueDate` first. An empty date sorts last.
5. Lower `id` first.

Ties resolve by `id`, so the same data returns the same result.

Reason: real obligations and due-today work come before other work.

### Light task

- The light task comes from the candidates that the main task did not pick.
- A light task has a duration of 15 minutes or less, or energy `1`.
- The picker returns the shortest light task. Ties resolve by `id`.
- The picker returns at most one light task.

### Energy

- The optional `energy` input from 1 to 3 changes only `intensity`.
- When the call omits `energy`, the tool uses the energy of today's newest check-in.
- Input energy wins over the check-in energy.
- `energySource` is `input` when the call sent energy, `checkIn` when the check-in supplied it, and `null` when neither did.
- When neither source has energy, `energy` is `null`.
- Energy never changes the main task or the light task.

Reason: the owner wants energy to change the tone of the suggestion, not the choice. Reason for the check-in default: the call needs no energy input when today's check-in exists.

### Calendar

- Busy time is an item with type `event` and status `active` or `inbox` that has a time block today.
- A task time block is a plan, not a conflict. It never reduces `freeMinutes`.
- An all-day event (`allDay` is `true`) is not busy time. `loadFreeMinutes` ignores it, so it never sets `freeMinutes` or `nextEvent`. See `docs/specs/items.md`.
- `freeMinutes` is `0` when now falls inside an event. An event is busy from its start up to its end. An event with no end is never busy.
- Otherwise `freeMinutes` is the whole minutes until the next event that starts at or after now. The next-event rule uses start ≥ now.
- When no event is left today, `freeMinutes` is `null`.
- `nextEvent` names the event behind `freeMinutes`. It is `null` when no event is left.
- Intensity is `light` when `freeMinutes` is below 30. Reason: a short gap fits a light task.
- The Calendar changes only `intensity`. It never changes the main task or the light task.

### Intensity

- `intensity` is `light` when `energy` is `1` or when `freeMinutes` is below 30. Otherwise it is `normal`.
- The `GET /api/next-task` route uses neither energy nor the Calendar. Its intensity comes from the candidates only.

### Output

`suggestNextTask` returns `main`, `light`, `intensity`, `note`, `freeMinutes`, `nextEvent`, `energy`, and `energySource`. The route returns `main`, `light`, and `intensity`. Both serialize `hardDeadline` and `promisedTo`.

- When `freeMinutes` is below 30 and an event exists, the note names the event. A `0` value means the owner is inside the event.
- `suggestNextTask` writes nothing. It never writes a CheckIn.

## Stuck help

`unstickMe` gives one first step for a task that the owner avoids.

### Input

- The owner passes `itemId`, or a `query`.
- A query matches a title with a case-insensitive contains check. It takes the most recently updated match.
- When no item matches, the tool returns `{found: false}`.

### Causes

The tool accepts six causes:

| Cause             | Timebox   |
| ----------------- | --------- |
| `dont_know_start` | 2 minutes |
| `too_big`         | 2 minutes |
| `fear_bad`        | 1 minute  |
| `missing_info`    | 5 minutes |
| `low_energy`      | 2 minutes |
| `not_important`   | 1 minute  |

### Behavior

- Without a cause, the tool asks one question with six options. Reason: the owner needs one question, not a form.
- With a cause, the tool writes only `lastSlipReason` on the item. Reason: the record keeps the reason and nothing else.
- With a cause, the tool returns one first step, the timebox and `strategy.ifThen`.
- When `rescheduleCount` is 3 or more, the tool returns `stillWorthIt`. With a cause, the tool appends the question "Việc này còn đáng làm không?" to the step. Reason: the owner rule for repeated slips.
- The tool never archives an item.
- The tool never reschedules an item.
- For `not_important` on an item with a promise, the tool tells the owner to tell the person before the owner archives the item.

The `procrastination_rescue` MCP prompt guides an outside client through the same steps.

### If–Then sentence

An If–Then sentence is a short plan in this form: "Sau khi <cue>, mình <tiny step>". The cue is a routine that the owner already does.

- With a cause, `strategy.ifThen` holds one If–Then sentence. The sentence starts with "Sau khi " and names the item title.
- The AI fills the cue from the owner's routine and offers the sentence once.
- The sentence is not stored, scheduled or repeated.
- Invariant: If–Then plans are not stored, scheduled or repeated.
  - Reason: report §4.2 wants a light plan without new chores.

## Obligation guard

The guard protects real obligations from changes the owner did not confirm.

- `guardObligationChange` runs before a manager write that changes an obligation item.
- The guard applies when the item has `hardDeadline` set to `true` or a non-blank `promisedTo`.
- The guard does not apply when the call passes `confirmedByUser: true`.
- A refused call returns `{ok: false, needsConfirmation: true, message}` and writes nothing.

`manageTask` applies the guard in these cases:

- The `archive` action always runs the guard for an obligation.
- An `update` runs the guard when `dueDate`, `scheduledAt`, `timeBlockStart`, or `timeBlockEnd` changes.
- An `update` runs the guard when the new status is `archived` or `snoozed`.

Reason: moving or shelving a real obligation needs the owner's confirmation.

The guard does not cover a direct edit of `hardDeadline`, `promisedTo`, or `commitment`. See Open questions.

## Reschedule proposals

- `proposeGuiltFreeReschedule` creates one pending action with a `slipReason` of at most 300 characters.
- Each proposed update carries `hardDeadline`, `promisedTo`, and `currentDueDate` for the item.
- The approval card shows the obligation flags before the owner confirms.
- The owner confirms or rejects the pending action.

Reason: the owner must see the cost of a move before confirming it.

## Intent tools

Intent tools save what the owner reports in one call. The calling agent splits the owner's words. The server parses amounts and saves the parts.

Reason: the owner chose caller splits and server parses, with no server model call. See `docs/decisions/2026-12-13-intent-tools-caller-splits.md`.

### triageChaos

- `triageChaos` (`src/lib/ai/capture-tools.ts`) saves a split brain dump. It takes 1 to 30 entries.
- Each entry has a `kind` of `expense`, `task`, `idea`, or `journal`, and text of 1 to 500 characters.
- A `task` or an `idea` becomes an inbox item with commitment `idea`. Reason: nothing is committed for the owner.
- A `journal` entry becomes an active journal item with the text as its content.
- An `expense` uses `parseVietnameseAmount` on its `amount`, or on its text when `amount` is absent.
- A `sure` amount becomes a VND expense. The default category is `Khác`.
- A `confirm` amount creates no transaction. It becomes one inbox idea and one row in `needsConfirm`. Reason: an unsure amount is never logged as money.
- All entries save in one transaction. A failed write saves nothing and returns an error.

### logFrictionless

- `logFrictionless` (`src/lib/ai/capture-tools.ts`) saves what the owner reports today in one transaction.
- The call needs at least one of `energy`, `habits`, `expenses`, or `note`.
- `energy` is 1 to 3. It writes one CheckIn row. `valence` is -2 to 2, and it is only allowed with `energy`.
- `habits` holds at most 10 entries. Each entry names a `habitId` or a `title` of an active habit.
- A title matches an active habit by exact text first, then by contains, ignoring case.
- An unknown habit fails the whole call. The call never creates a habit.
- Each habit log uses `logHabitForDayKey`. A habit already logged today returns `alreadyLogged: true` and writes nothing. Reason: a retry must not double a log.
- `logFrictionless` never deletes a habit log. Reason: the call reports what happened, and it never undoes a log.
- `expenses` holds at most 10 entries. Each one follows the same expense rule as `triageChaos`.
- `note` becomes one inbox item of type `note` with commitment `idea`.
- The tool description tells the agent to use `suggestNextTask` `energy` when it only needs energy for a suggestion. Reason: a suggestion must not write a CheckIn.

### Shared rules

- `triageChaos` and `logFrictionless` are `CREATE` tools. Read tokens do not see them.
- Neither tool calls a model. Reason: the server parses the amounts deterministically.

## Capture

- `quickCaptureItem` defaults to commitment `idea` when `commitment` is omitted and `status` is not `active`.
- When `status` is `active` and `commitment` is omitted, `quickCaptureItem` saves commitment `commit`.
- When the caller passes an explicit `commitment`, `quickCaptureItem` keeps that value.
- When `status` is omitted, the tool sets status `active` for a committed item and status `inbox` for `idea` or `want`.
- The tool runs `normalizeObligationFields` with base commitment `idea` before it writes.
- `manageTask` `update` passes `status` to `normalizeObligationFields` with the stored item. Setting `status` to `active` without an explicit `commitment` promotes an `idea` item to `commit`. An explicit `commitment` always stays as sent, and `want`, `commit`, and `scheduled` stay unchanged.

Reason: a capture starts as a thought until the owner commits or activates it. See `docs/specs/items.md`.

## Finance capture

- The agent passes an amount the owner typed in `amountText`. A computed number goes in `amount`.
- Reason: a clear typed amount logs at once, so only an unclear unit needs the owner.
- When `logFinanceTransaction` returns `needsConfirmation`, the agent asks once "Bạn muốn ghi bao nhiêu?". It names `suggestedAmount` when the tool returns one.
- Reason: the owner confirms only an unclear unit. The agent never guesses it.
- After logging, the agent reports in one short line.
- The agent offers to park an unplanned purchase when the owner says "cất" or "để sau". It parks the purchase when the owner asks.
- A park needs one line of reason. The agent asks once for the reason when it is missing.
- Reason: the reason shows on the cooling-off card, so the owner sees why the purchase waited.
- After a park, the agent replies with the tool's `message` verbatim.
- Reason: the fixed line sets the wait time and makes no buy offer.
- The agent never shows parked items again unless the owner asks.
- Reason: report §4.4 asks for no buy-again nudges. A nudge asks the owner to buy something the owner chose to wait on.
- See `docs/specs/finance.md` for the cooling-off cart and the amount rules.

## Agent rules

The agent prompt contains these rules for the owner's next task and obligations:

- The agent names one main task and at most one light task.
- The agent asks at most one question for a stuck task.
- The agent uses energy only to choose the intensity.
- The agent does not state days late or backlog counts.
- The agent always names the real deadline and the promised person of an obligation.
- The agent never moves or shelves an obligation on its own. It asks first or uses `proposeGuiltFreeReschedule`.
- The agent captures an idea by default. It commits an item only when the owner asks.
- The agent calls `logFrictionless` only for what the owner reports. It uses `suggestNextTask` `energy` to pick a light task.
- The agent offers one If–Then sentence from `ifThen` for a stuck task. It does not save or repeat the sentence.

Reason: the owner rules for focus and for obligations.

## MCP parity

- Each manager tool registers as an MCP tool through the loop in `registerManagerTool`.
- Adding a manager tool adds an MCP tool with the same name.
- The `procrastination_rescue` prompt adds step 4. The step offers one If–Then sentence and says not to save it.

Reason: not stated in the code.

### Output schemas

- Every MCP tool declares an `outputSchema`. The schema is zod and describes the JSON wire shape: ISO date strings and exact nullability.
- Manager tools set it on `tool({ outputSchema })`. Their schemas live in `src/lib/ai/output-schemas/{core,life,finance}.ts`, one export `<toolName>OutputSchema` per tool.
- The three native MCP tools (`getFinanceSummary`, `listPendingActions`, and `listGoalsAndProjects` in `src/lib/mcp/server.ts`) use schemas from the same files.
- Each tool's `execute` return type is `z.infer` of its output schema. A result shape change fails typecheck.
- A successful object result goes out as pretty JSON text and as `structuredContent`. The MCP SDK validates `structuredContent` against the schema.
- A thrown error returns `isError` without `structuredContent`.

### Tool annotations

- Every MCP tool has annotations: `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` set to `false`.
- The annotations come from one registry, `MCP_TOOL_ANNOTATIONS` in `src/lib/mcp/tool-meta.ts`.
- Typecheck enforces one registry entry for each tool.

### Adding an MCP tool

1. Write `<toolName>OutputSchema` in `src/lib/ai/output-schemas/`.
2. Pass it to `tool()` as `outputSchema`.
3. Type `execute` with `z.infer` of that schema.
4. Add one entry to `MCP_TOOL_ANNOTATIONS` in `src/lib/mcp/tool-meta.ts`.
5. Set `readOnlyHint: true` only when no path writes. Read tokens see exactly the tools marked `readOnlyHint: true`.

The MCP server has 34 tools, 6 resources, and 7 prompts.

### Resources

- `lifeos://context/now` returns `now`, `timezone`, and the `suggestNextTask` result with no `energy` input.
- `lifeos://goals/north-star` returns the top 3 active goals by priority and the active projects in their domains. There is no north-star flag. Reason: owner decision on 2026-12-13.
- The two new resources are listed for read and full tokens. Reading them writes nothing.
- The four older resources stay unchanged.

### Prompts

- `weekly_retrospective` (no arguments) reviews the last 7 days. It names wins first, gives at most 3 small changes, and saves an insight only after the owner agrees. Reason: the owner rule for no guilt.
- `soft_decline_or_catchup` (`person`, optional `situation`) drafts one short Vietnamese message. It never sends anything.
- `inbox_bankruptcy` (no arguments) calls `declareBacklogBankruptcy` `preview`, asks once, then calls `apply`. It tells the owner that `undo` is available.
- The four older prompts stay unchanged.
- Each prompt text names only tools that the server registers.

## Backlog bankruptcy

- `declareBacklogBankruptcy` (`src/lib/ai/focus-tools.ts`) runs Clean Slate with an adjustable idle threshold. See `docs/specs/items.md`.
- `idleDays` is 7 to 90 and defaults to 14. A value outside that range fails input validation.
- The tool takes `preview`, `apply`, or `undo`. Preview writes nothing.
- `apply` changes only rows that pass the same `idleDays` check at apply time.
- The tool is `MUTATE`. Read tokens do not see it.

## Slack input

The Slack route sends the owner's message to the manager agent. The message can carry text, an image, or a voice clip.

- `src/routes/api/slack/events.ts` accepts a message from the allowed user when it has text or media. `hasSlackMedia` (`src/lib/slack/files.ts`) finds the media. Media is an image or audio file. A `slack_audio` file counts as audio.
- The route passes the raw files to `runSlackAgentTurn` (`src/lib/slack/agent-turn.ts`). The route does not download files.
- In the background, `prepareSlackMediaInput` (`src/lib/slack/files.ts`) downloads the media with the Slack bot token:
  - It handles at most 4 media files. The other media files count as skipped.
  - It skips a file whose declared size is over 10 MB. It stops adding files at a total of 20 MB.
  - It skips a file whose response is not OK.
  - It reads each response body in full, then checks the size again against the same limits.
  - It skips a response whose type is HTML. Slack sends HTML when the bot lacks `files:read`, so HTML may mean that scope is missing. It does not prove it. It logs one warning per process. The check ignores letter case.
  - A network error stops the turn, and the owner gets the error reply.
- Skipped files add one note for all of them: `[Không mở được N tệp]`. When the message has no text and no file downloads, one placeholder replaces the note: `[Tin nhắn chỉ có tệp nhưng mình không mở được]`.
- `buildUserContent` (`src/lib/ai/media-input.ts`) builds the model message from the downloaded files:
  - Images become file parts for every provider.
  - Voice becomes a file part for Google.
  - Voice becomes a transcript for OpenAI. The OpenAI provider sets `transcriptionModel` to `whisper-1` (`src/lib/ai/provider.ts`). The prompt gets `[Tin nhắn thoại] <transcript>`.
  - Any other provider, or a failed transcription, adds `[Tin nhắn thoại: chưa chuyển được thành chữ, hãy nhờ bạn gõ lại]`. The note tells the agent to ask the owner to type the message.
- Chat history stores text only: the typed text, placeholders, transcripts, and the voice note. It never stores bytes. Placeholders are `[đã gửi N ảnh]` for images and `[đã gửi 1 tin nhắn thoại]` for each voice clip sent to Google.
- Required Slack bot scope: `files:read`.
- Reason: voice uses the configured provider, with no new paid service. See `docs/decisions/2026-12-14-slack-voice-input.md`.

## Sleep protection

The owner can set an optional bedtime. When it is set, the assistant protects sleep. A sleep phase is one of three parts of the day that the bedtime sets.

- The preference `bedtime` holds `HH:mm` or `null`. The default is `null`, which means off.
  - The preference is `StoredPreferences.bedtime` in `src/lib/services/preferences.ts`.
  - The owner sets it in `src/components/life-os/bedtime-setting.tsx`.
- `getSleepPhase` in `src/lib/sleep.ts` returns the sleep phase for a local time. It returns `null` when bedtime is off.
- The phases are `windDown`, `caffeineLate` and `day`. The windows wrap past midnight in the owner's timezone:
  - `windDown` runs from bedtime minus 60 minutes to bedtime plus 6 hours.
  - `caffeineLate` runs from bedtime minus 8 hours to bedtime minus 60 minutes.
  - `day` covers all other times.
- `buildSystemPrompt` in `src/lib/ai/agent.ts` always adds the local time as `HH:mm`. When bedtime is set, it also adds the bedtime and the phase.
- Rule 15 applies only when bedtime is set:
  - In `windDown`, new captures go to the inbox as ideas. The assistant adds at most one light task for tomorrow morning.
  - In `caffeineLate`, the assistant gives one soft caffeine note when coffee or tea comes up.
  - The assistant never scores sleep and never asks about sleep.
- Reasons: report §4.5 (caffeine 6–9 hours before bedtime, nothing piled onto the morning after 23:00), §6.3 (sleep first, no orthosomnia), §7.2 rule 6.

## Recall

Recall helps the owner remember a topic before the assistant shows saved notes. A takeaway is the content of a saved note, trimmed and cut to 280 characters. It is null when the content is empty.

- The tool `recallLearning` in `src/lib/ai/item-tools.ts` takes a `topic`. It is also exposed over MCP.
- The tool returns one fixed recall question and up to 3 matching note or bookmark items. It skips archived items.
- The recall question is: "Không nhìn lại bài, bạn còn nhớ ý nào dùng được cho việc hiện tại?"
- The assistant asks the question first. It shows the notes only after the owner answers.
- At the end of learning, the assistant asks for one line: "mình học được gì". It saves that line to the item content with `manageItem` `update`. It keeps the existing content.
- Invariant: nothing is stored or scheduled for recall, so a review backlog cannot form.
  - Reason: report §6.4 (retrieval practice, the owner writes the takeaway) and the no-backlog rule in the P1a ticket.

## Invariants

- A proposal tool never writes the target item. Reason: the owner confirms each change.
- The agent runs at most 5 steps per chat turn. Reason: the code sets this limit.
- The guard never lets a refused obligation change write anything. Reason: a refused call must leave the item unchanged.
- `unstickMe` writes only `lastSlipReason`. Reason: the stuck help must not change the plan.
- `unstickMe` is the report's `unstick_me`. No second tool with that job exists. Reason: one tool covers the stuck help.
- `suggestNextTask` and `lifeos://context/now` never write a CheckIn. Reason: a suggestion must not record energy.
- `triageChaos` and `logFrictionless` never create a FinanceTransaction for an unsure amount. Reason: an unsure amount is never logged as money.

## Open questions

- `manageTask` does not guard a direct edit of `hardDeadline`, `promisedTo`, or `commitment`. The agent rules ask for confirmation, but the code does not enforce it for those fields. The code does not state whether this gap is intended.
- The next-task loader reads at most 100 candidates ordered by obligation first. When more than 100 committed tasks exist, a due-today soft task can fall outside the read. The code does not state whether the limit is acceptable.
- `src/lib/ai/tools.ts`: the `getTodayContext` description and the morning briefing prompt use the word overdue. The owner rule for face-safe display is in `docs/specs/items.md`. Confirm whether model-facing text needs the same rule.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
- `docs/decisions/2026-12-14-slack-voice-input.md`
- `docs/decisions/2026-12-14-cooling-off-cart-as-item.md`
- `docs/decisions/2026-12-13-intent-tools-caller-splits.md`
