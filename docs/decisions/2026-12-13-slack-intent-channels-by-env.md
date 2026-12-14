# Slack intent channels are set by env vars

## Context

- Slack config is env-only. No Slack key exists in the stored preferences.
- The owner uses four Slack channels for four purposes: #today, #dump, #finance and #wins.
- The owner sets the channel ids once, and an unset id must change nothing.

## Decision

- Each intent channel id is one optional env var: `SLACK_TODAY_CHANNEL_ID`, `SLACK_DUMP_CHANNEL_ID`, `SLACK_FINANCE_CHANNEL_ID` and `SLACK_WINS_CHANNEL_ID`.
- An intent changes only one system-prompt line. The code paths do not change, so the AI tools stay the only write path.
- #wins saves a journal entry through the AI. It does not use a fixed write that skips the AI.

## Consequence

- The owner sets the ids in Vercel once. Unset vars keep the behaviour from before the intent channels.
- Each #wins message costs one model call.
- The planned P2 weekly roll-up queries the `🎉 Win:` title prefix. A change to that prefix breaks the roll-up.
