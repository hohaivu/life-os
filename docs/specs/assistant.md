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
- **MCP:** the Model Context Protocol server. It exposes the manager tools to outside clients.

## Entry points

| Entry point                                     | Code                            | Purpose                                                     |
| ----------------------------------------------- | ------------------------------- | ----------------------------------------------------------- |
| `runManagerAgent`                               | `src/lib/ai/agent.ts`           | Runs one chat turn.                                         |
| `buildManagerTools`                             | `src/lib/ai/tools.ts`           | Builds the tool set for the agent.                          |
| `buildFocusTools`                               | `src/lib/ai/focus-tools.ts`     | Builds `suggestNextTask` and `unstickMe`.                   |
| `pickMainAndLight` and `loadNextTaskCandidates` | `src/lib/services/next-task.ts` | Pick the main task and the light task from stored items.    |
| MCP server                                      | `src/lib/mcp/server.ts`         | Exposes tools, resources, and prompts.                      |
| `GET /api/next-task`                            | `src/routes/api/next-task.ts`   | Returns the main task and the light task for the dashboard. |

## Chat turn flow

1. The agent loads the owner preferences.
2. The agent loads the last 12 chat messages.
3. The agent loads up to 25 user memories.
4. The agent saves the user message.
5. The model runs with at most 5 steps.
6. The agent saves the assistant message with its tool calls.

Reason: the 5-step limit caps the cost of one chat turn. The code does not state a reason for the exact number.

## Tool classes

- Immediate tools include `quickCaptureItem`, `manageHabit`, `toggleHabit`, `manageJournal`, `manageSymptom`, `manageContact`, `manageTask`, `completeTask`, `manageItem`, `manageProject`, `logFinanceTransaction`, `manageCoolingOffCart`, `suggestNextTask`, `unstickMe`, and `saveUserMemory`.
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
- `intensity` is `light` when `energy` is `1`. Otherwise it is `normal`.
- Energy never changes the main task or the light task.

Reason: the owner wants energy to change the tone of the suggestion, not the choice.

### Output

`suggestNextTask` returns `main`, `light`, `intensity`, and a `note`. The route returns `main`, `light`, and `intensity`. Both serialize `hardDeadline` and `promisedTo`.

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
- With a cause, the tool returns one first step and the timebox.
- When `rescheduleCount` is 3 or more, the tool returns `stillWorthIt`. With a cause, the tool appends the question "Việc này còn đáng làm không?" to the step. Reason: the owner rule for repeated slips.
- The tool never archives an item.
- The tool never reschedules an item.
- For `not_important` on an item with a promise, the tool tells the owner to tell the person before the owner archives the item.

The `procrastination_rescue` MCP prompt guides an outside client through the same steps.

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

Reason: the owner rules for focus and for obligations.

## MCP parity

- Each manager tool registers as an MCP tool through the loop in `registerManagerTool`.
- Adding a manager tool adds an MCP tool with the same name.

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

## Invariants

- A proposal tool never writes the target item. Reason: the owner confirms each change.
- The agent runs at most 5 steps per chat turn. Reason: the code sets this limit.
- The guard never lets a refused obligation change write anything. Reason: a refused call must leave the item unchanged.
- `unstickMe` writes only `lastSlipReason`. Reason: the stuck help must not change the plan.

## Open questions

- `manageTask` does not guard a direct edit of `hardDeadline`, `promisedTo`, or `commitment`. The agent rules ask for confirmation, but the code does not enforce it for those fields. The code does not state whether this gap is intended.
- The next-task loader reads at most 100 candidates ordered by obligation first. When more than 100 committed tasks exist, a due-today soft task can fall outside the read. The code does not state whether the limit is acceptable.
- `src/lib/ai/tools.ts`: the `getTodayContext` description and the morning briefing prompt use the word overdue. The owner rule for face-safe display is in `docs/specs/items.md`. Confirm whether model-facing text needs the same rule.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
- `docs/decisions/2026-12-14-slack-voice-input.md`
- `docs/decisions/2026-12-14-cooling-off-cart-as-item.md`
