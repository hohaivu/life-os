# Memory insights run in the morning cron

## Context

Memory insights need one daily run. Vercel Hobby allows one daily cron. The owner chose no external scheduler and no paid plan (`docs/decisions/2026-12-13-reminders-morning-digest.md`).

## Decision

- The insight pass starts inside the existing `morning` cron, after the scheduler and before the Slack check.
- The pass runs in the background, so the briefing never waits for it.
- The pass takes its own daily `memory` lock. A second morning call on the same day does not run it.
- The pass uses the cheap model tier, `resolveLanguageModel(undefined, "cheap")`. No separate light tier is added.
- An error in the pass never changes the briefing result.

## Consequence

- The pass runs once a day over the previous 24 hours. Its timing follows the morning cron, not a night slot.
- A failed pass keeps the day locked, so that day's window is lost.
- The pass makes at most one model call a day.
- Upgrade path: move the pass to its own nightly cron when a second cron slot is available.
