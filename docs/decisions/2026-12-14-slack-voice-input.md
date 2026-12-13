# Slack voice uses the configured provider

## Context

A Slack voice clip must reach the agent. The owner already configured one AI provider key. The project adds no paid plan, so a second transcription service is not an option.

## Decision

- Google models receive the voice clip as an audio file part.
- OpenAI transcribes the clip with the same key that the chat model uses.
- Other providers, and failed transcriptions, get a note that asks the owner to type the message.

## Consequence

- Voice does not work with Anthropic or openai-compatible providers. The reply asks the owner to type.
- No new paid service and no new dependency is added.
- Assumption: the owner accepts typing as the fallback. The alternative is a second provider key for transcription.
