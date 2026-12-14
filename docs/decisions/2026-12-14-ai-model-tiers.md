# Two AI model tiers, with built-in IDs for Anthropic only

## Context

A silent model default can stop working when a provider retires the model. Recorded retirements: `gemini-2.5-flash` on 2026-12-01 and `gpt-4o-mini` on 2027-01-14.

## Decision

- The main tier runs the assistant chat. The cheap tier runs inbox triage.
- Anthropic has built-in IDs: `claude-opus-5-5` for main and `claude-haiku-5-5` for cheap.
- Other providers have no built-in ID. The owner sets a model ID.
- For Anthropic, the owner's model override changes only the main tier.

## Consequence

- Google, OpenAI, and OpenAI-compatible AI calls fail until the owner sets a model ID.
- A new Anthropic model needs one edit in `src/lib/ai/models.ts`.
- Cheap tasks keep Haiku 5.5 when the owner changes the main model.
