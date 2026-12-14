# Intent tools: caller splits, server parses

## Context

The owner wants one call to save a brain dump or a check-in with habits and expenses. A server model call could split the text, but it costs tokens, needs the AI config and depends on another open PR. The calling agent already is a model and can split the text.

## Decision

- The calling agent splits the owner's words into typed entries.
- The server parses Vietnamese amounts with `parseVietnameseAmount`. It makes no model call.
- `triageChaos` and `logFrictionless` save all parts in one transaction.
- Only a `sure` amount becomes a transaction. A `confirm` amount becomes an inbox idea.

## Consequence

- The server cost stays at zero model calls.
- The result depends on the calling agent's split. A poor split saves poor entries.
- The rejected option is a server cheap-model split. It needs PR #37, costs tokens and needs AI config.
