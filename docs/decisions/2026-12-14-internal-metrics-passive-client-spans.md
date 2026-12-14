# Internal metrics from passive client events

## Context

The owner wants to see how much time the system costs. The app has no analytics service. The owner rules out prompts and consent steps for these metrics.

## Decision

Upkeep time and entry abandonment come from client interaction events. The app stores them in its own `UsageEvent` table. Time to resume comes from existing activity rows. No third-party analytics runs.

## Consequence

- Upkeep time is a proxy. It measures web interaction on four surfaces only.
- Slack approvals and chat corrections are not timed.
- App opens are not counted as activity.
- The `UsageEvent` table has no retention yet. See `docs/specs/metrics.md`.
