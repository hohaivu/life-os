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
3. The agent loads up to 25 in-use user memories. See `docs/specs/memory.md`.
4. The agent saves the user message.
5. The model runs with at most 5 steps.
6. The agent saves the assistant message with its tool calls.

Reason: the 5-step limit caps the cost of one chat turn. The code does not state a reason for the exact number.

## Tool classes

- Immediate tools include `quickCaptureItem`, `manageHabit`, `toggleHabit`, `manageJournal`, `manageSymptom`, `manageContact`, `manageTask`, `completeTask`, `manageItem`, `manageProject`, `logFinanceTransaction`, `suggestNextTask`, `unstickMe`, and `saveUserMemory`.
- `saveUserMemory` takes an optional `source`: `explicit` (the default) or `inferred`. See `docs/specs/memory.md`.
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

## Agent rules

The agent prompt contains these rules for the owner's next task and obligations:

- The agent names one main task and at most one light task.
- The agent asks at most one question for a stuck task.
- The agent uses energy only to choose the intensity.
- The agent does not state days late or backlog counts.
- The agent always names the real deadline and the promised person of an obligation.
- The agent never moves or shelves an obligation on its own. It asks first or uses `proposeGuiltFreeReschedule`.
- The agent captures an idea by default. It commits an item only when the owner asks.
- The agent never states a personal pattern from one or two observations.

Reason: the owner rules for focus and for obligations.

## MCP parity

- Each manager tool registers as an MCP tool through the loop in `registerManagerTool`.
- Adding a manager tool adds an MCP tool with the same name.

Reason: not stated in the code.

## Model tier

The app has two model tiers, `main` and `cheap`. `resolveLanguageModel` in `src/lib/ai/provider.ts` picks one. The default tier is `main`.

- The manager agent uses `main`.
- The `cheap` tier serves the memory insight pass (`src/lib/services/memory-insights.ts`) and the smart inbox route (`src/routes/api/ai/smart-inbox.ts`).
- For Anthropic, `main` is `claude-opus-5-5` and `cheap` is `claude-haiku-5-5`. The IDs live in `src/lib/ai/models.ts`.
- For Anthropic, the `cheap` tier ignores the owner's model setting and `AI_MODEL`. The `main` tier uses that setting.
- For a provider without built-in IDs, the model setting serves both tiers. Code: `src/lib/ai/provider.ts:118`.
- There is no separate light tier and no `AI_LIGHT_MODEL` variable.

Reason for two tiers: not stated in the code.

### Provider shown in Settings

- When no provider is saved, the preferences read returns the provider set by the environment. Otherwise it returns the default provider. Reason: the code comment says the shown provider must match the provider the resolver uses.
- `Save AI Settings` sends the shown provider with any new API key. Reason: the code comment says a key must not land on a different, environment-set provider.

## Invariants

- A proposal tool never writes the target item. Reason: the owner confirms each change.
- The agent runs at most 5 steps per chat turn. Reason: the code sets this limit.
- The guard never lets a refused obligation change write anything. Reason: a refused call must leave the item unchanged.
- `unstickMe` writes only `lastSlipReason`. Reason: the stuck help must not change the plan.

## Open questions

- `manageTask` does not guard a direct edit of `hardDeadline`, `promisedTo`, or `commitment`. The agent rules ask for confirmation, but the code does not enforce it for those fields. The code does not state whether this gap is intended.
- The next-task loader reads at most 100 candidates ordered by obligation first. When more than 100 committed tasks exist, a due-today soft task can fall outside the read. The code does not state whether the limit is acceptable.
- `src/lib/ai/provider.ts:118`: for Anthropic, the `cheap` tier ignores the owner's model setting. The code does not state whether this is intended.
- `src/lib/ai/tools.ts`: the `getTodayContext` description and the morning briefing prompt use the word overdue. The owner rule for face-safe display is in `docs/specs/items.md`. Confirm whether model-facing text needs the same rule.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
