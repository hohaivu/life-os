# Assistant

The assistant domain runs the AI manager agent. It reads the owner's data, answers in chat, and proposes changes that the owner confirms.

## Terms

- **Manager agent:** the chat agent that calls tools. Code: `src/lib/ai/agent.ts`.
- **Immediate tool:** a tool that changes data at once.
- **Proposal tool:** a tool that creates a pending action. The owner confirms or rejects it.
- **Pending action:** a stored proposal with status `pending`.
- **MCP:** the Model Context Protocol server. It exposes the same tools to outside clients.

## Entry points

| Entry point | Code | Purpose |
| --- | --- | --- |
| `runManagerAgent` | `src/lib/ai/agent.ts` | Runs one chat turn. |
| `buildManagerTools` | `src/lib/ai/tools.ts` | Builds the tool set for the agent. |
| MCP server | `src/lib/mcp/server.ts` | Exposes tools, resources, and prompts. |
| `GET /api/next-task` | `src/routes/api/next-task.ts` | Returns the next task for the owner. |

## Chat turn flow

1. The agent loads the owner preferences.
2. The agent loads the last 12 chat messages.
3. The agent loads up to 25 user memories.
4. The agent saves the user message.
5. The model runs with at most 5 steps.
6. The agent saves the assistant message with its tool calls.

Reason: the 5-step limit caps the cost of one chat turn. The code does not state a reason for the exact number.

## Tool classes

- Immediate tools include `quickCaptureItem`, `manageHabit`, `toggleHabit`, `manageJournal`, `manageSymptom`, `manageContact`, `manageTask`, `completeTask`, `manageItem`, `manageProject`, `logFinanceTransaction`, and `saveUserMemory`.
- Proposal tools include `proposeGoalDecomposition`, `proposeDailyTimeBlocks`, `proposeGuiltFreeReschedule`, and `proposeBudgetUpdate`.
- Proposal tools never change data. They create a pending action.

Reason: the owner confirms each change that the assistant proposes.

## Next-task and stuck help

- `suggestNextTask` picks one main task and one light task for the owner.
- `unstickMe` gives a short first step for a task the owner avoids.
- The `procrastination_rescue` MCP prompt guides the owner through `unstickMe`.
- `GET /api/next-task` returns the same candidate that `suggestNextTask` picks.

Reason: the owner asked for one clear next action, not a list.

## Obligation guard

- `manageTask` asks the owner first before it changes an obligation field.
- An obligation field is `hardDeadline` or `promisedTo`.
- The guard checks `confirmedByUser` before the write.

Reason: the owner states that obligations change only with explicit confirmation.

## Reschedule annotations

- `proposeGuiltFreeReschedule` shows whether each item has a hard deadline or a promise.
- The proposal payload keeps `slipReason` and one update per item.

Reason: the owner must see the cost of a move before confirming it.

## Capture default

- `quickCaptureItem` creates items with commitment `idea` by default.

Reason: a capture is a thought until the owner commits. See `docs/specs/items.md`.

## Invariants

- A proposal tool never writes the target item. Reason: the owner confirms each change.
- The agent runs at most 5 steps per chat turn. Reason: the code sets this limit.
- The agent does not change obligation fields without confirmation. Reason: the owner rule for obligations.

## Unverified names

These names come from the Spec delta. They are not in the base commit. Their code lands on the feature branches for items 9 to 13.

- `suggestNextTask`, `unstickMe`, `procrastination_rescue`, `src/routes/api/next-task.ts`, `pickMainAndLight`, `loadNextTaskCandidates`, `guardObligationChange`, `confirmedByUser`

## Open questions

- `src/lib/ai/tools.ts:38`: the `getTodayContext` description and the morning briefing prompt use the word overdue. The code does not change behaviour from this wording. The owner rule for face-safe display is in `docs/specs/items.md`. Confirm whether the agent text needs the same rule.

## Related decisions

- `docs/decisions/2026-12-13-commitment-and-obligation-columns.md`
