# Slack

The Slack domain connects the owner's Slack workspace to the manager agent. It receives Slack messages and button taps, runs AI turns, and posts the daily messages and the replies to Slack channels.

## Terms

- **Manager agent**: the AI agent that answers chat turns and calls tools. See `docs/specs/assistant.md`.
- **AI turn**: one run of the manager agent for one Slack message or one button tap. Each turn posts its reply in a thread.
- **Intent channel**: a Slack channel with one purpose. The app has four: #today, #dump, #finance and #wins.
- **Channel id**: the Slack id of a channel or a direct message.
- **`ts`**: the Slack timestamp id of one message.
- **`thread_ts`**: the `ts` of the message that starts a thread. A message that starts no thread has no `thread_ts`.
- **Thread id**: the key that groups the AI conversation. The app builds it as `slack-<channelId>-<threadTs>`.
- **Action prefix**: the text before the first `:` in a button `action_id`. The text after the colon is the argument.
- **Block Kit**: the Slack layout format for messages. Each message holds blocks, and each block holds buttons or text.
- **Owner**: the one Slack user whose id is in `SLACK_ALLOWED_USER_ID`.
- **Vercel**: the host of the app. Vercel sets some env vars at runtime.

## Entry points

| Entry point                    | Code                                                | Purpose                                                                                         |
| ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `POST /api/slack/events`       | `src/routes/api/slack/events.ts`                    | Receives Slack messages and mentions. Starts one AI turn for each event that passes the checks. |
| `POST /api/slack/interactions` | `src/routes/api/slack/interactions.ts`              | Receives button taps. Runs one handler for each button.                                         |
| Agent turn                     | `src/lib/slack/agent-turn.ts` (`runSlackAgentTurn`) | Runs the manager agent, posts the reply and posts proposal cards.                               |
| Intent channels                | `src/lib/slack/channels.ts`                         | Maps a channel id to an intent and holds the intent prompt notes.                               |
| Outbound client                | `src/lib/slack/client.ts`                           | Posts messages, picks the default channel and updates proposal cards.                           |
| Block builders                 | `src/lib/slack/blocks.ts`                           | Builds the Block Kit messages and `getAppBaseUrl`.                                              |

## Environment variables

Slack config uses env vars only. No Slack setting exists in the stored preferences. Reason: not stated in the code.

| Variable                        | Required      | Purpose                                                                                           |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------- |
| `SLACK_BOT_TOKEN`               | Yes           | Bot token for every Slack API call. Without it, no message posts.                                 |
| `SLACK_SIGNING_SECRET`          | Yes           | Checks the signature of each request from Slack.                                                  |
| `SLACK_ALLOWED_USER_ID`         | Yes           | The owner's Slack user id. The events route ignores other users.                                  |
| `SLACK_DEFAULT_CHANNEL_ID`      | No            | Outbound channel after `SLACK_TODAY_CHANNEL_ID`. Unset means the owner DM.                        |
| `SLACK_TODAY_CHANNEL_ID`        | No            | The #today channel. Outbound default. Unset means no change.                                      |
| `SLACK_DUMP_CHANNEL_ID`         | No            | The #dump channel. Unset means no intent note for #dump.                                          |
| `SLACK_FINANCE_CHANNEL_ID`      | No            | The #finance channel. Unset means no intent note for #finance.                                    |
| `SLACK_WINS_CHANNEL_ID`         | No            | The #wins channel. Unset means no intent note for #wins.                                          |
| `APP_BASE_URL`                  | Recommended   | The app base for links, such as `https://<production domain>`. No trailing slash.                 |
| `VERCEL_PROJECT_PRODUCTION_URL` | Set by Vercel | The production host with no scheme. The owner does not set it. Used when `APP_BASE_URL` is empty. |

- The four intent vars are optional. Reason: the owner sets each channel id once, and an unset id changes nothing.

### Owner setup on Vercel

The owner sets these in Vercel under Project, Settings, Environment Variables, for Production:

1. `APP_BASE_URL` = `https://<production domain>`. Reason: links then open the production domain.
2. `SLACK_TODAY_CHANNEL_ID`, `SLACK_DUMP_CHANNEL_ID`, `SLACK_FINANCE_CHANNEL_ID` and `SLACK_WINS_CHANNEL_ID`. Each value is the channel id from the channel's About panel. Each one is optional. Reason: see the intent vars above.
3. Redeploy the app after saving. Reason: not stated in the code.

The owner also sets these in the Slack app, not in Vercel. Reason for each step: not stated in the code.

- Create the four channels and run `/invite @<bot>` in each one.
- Subscribe the bot events `message.channels`, and `message.groups` for private channels.
- Add the scopes `channels:history`, and `groups:history` for private channels.
- Reinstall the Slack app when Slack asks.

## Outbound messages

- A message with no explicit channel goes to the first match of: `SLACK_TODAY_CHANNEL_ID`, `SLACK_DEFAULT_CHANNEL_ID`, then the owner DM. Reason: the design sends daily messages to #today. The order after #today is not stated in the code.
- The owner DM opens with `SLACK_ALLOWED_USER_ID`. It is the last fallback. Reason: not stated in the code.
- An explicit `channel` argument always wins over the default. Reason: not stated in the code.
- When no target resolves, `postSlackMessage` logs a warning and returns `null`. Reason: not stated in the code.
- Every cron message uses this default: the morning, midday, evening and weekly messages and the reminder messages. Reason: the design sends daily messages to #today.
- The cron route in `src/routes/api/cron/$job.ts` passes no `channel`. Reason: not stated in the code.

## Intent channels (inbound)

The owner sends a message in an intent channel. The events route runs an AI turn for it when the message passes the checks in the next section. The intent adds one line to the system prompt. Reason: the intent changes only the AI instructions, so the AI tools stay the only write path.

| Intent    | Env var                    | Prompt note the AI receives                                                                                                                                       |
| --------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `today`   | `SLACK_TODAY_CHANNEL_ID`   | None. The turn gets no extra line.                                                                                                                                |
| `dump`    | `SLACK_DUMP_CHANNEL_ID`    | Split the text into items. Capture each item as an `idea` with `quickCaptureItem`. Log money with `logFinanceTransaction`. Do not set a deadline or a commitment. |
| `finance` | `SLACK_FINANCE_CHANNEL_ID` | Treat the text as a transaction and log it with `logFinanceTransaction`. Ask one question when the amount or unit is unclear.                                     |
| `wins`    | `SLACK_WINS_CHANNEL_ID`    | Save the text with `manageJournal` action `create`. The title starts with `🎉 Win:`. Reply with one short congratulation.                                         |

- The notes are instructions to the AI. The code does not check the AI result against them. Reason: the AI tools are the only write path, so the code leaves the result to them.
- A message in a DM, or in a channel with no intent var, gets no note. Reason: an unset intent changes nothing.
- Each note is an exact string in `SLACK_INTENT_NOTES`. The note text is the only intent behaviour. Reason: the intent changes only one system-prompt line, as the decision file states.
- The prompt adds the note just before the long-term memory section. Reason: not stated in the code.

### Replies

- Each AI reply goes into a thread of the source message. The thread is `thread_ts`, or `ts` when no thread exists. Reason: the thread id groups the AI conversation history.
- A reply goes only to the source channel and the source thread. Reason: not stated in the code.
- The turn posts a proposal card for each pending action in the same thread. Reason: not stated in the code.
- When the turn fails, the app posts `⚠️ Xin lỗi, mình gặp sự cố khi xử lý yêu cầu này:` with the error text. The app ignores a failure of this post. Reason: not stated in the code.

## Inbound events (`POST /api/slack/events`)

The route checks each request in this order:

1. A request with an `x-slack-retry-num` header returns `ok` with `ignored: retry`. Reason: not stated in the code.
2. A request with a bad signature returns `401`. Reason: the signature proves that Slack sent the request.
3. A request with invalid JSON returns `400`. Reason: not stated in the code.
4. A `url_verification` request returns its `challenge`. Reason: not stated in the code.
5. A bot message, a subtype other than `file_share`, or a type other than `message` or `app_mention` returns `ok` and does no work. Reason: not stated in the code.
6. When `SLACK_ALLOWED_USER_ID` is unset or blank, the route ignores the event. Reason: not stated in the code.
7. When the event user is not the owner, the route ignores the event. Reason: the app is single-user, so only the owner gets a turn.
8. Mention tags such as `<@U123>` are removed from the text. Reason: the AI gets only the request text, not the mention tag.
9. An empty text is ignored. Reason: not stated in the code.
10. A message with no channel or no `ts` is ignored. Reason: the reply needs both a channel and a thread id.
11. An `app_mention` in a configured intent channel is ignored with `duplicate_mention`. Reason: the same mention also arrives as a `message` event in a subscribed channel.
12. Any other event starts `runSlackAgentTurn` in the background and returns `ok`. Reason: the turn runs in the background, so the route returns `ok` without waiting.

- Only events that pass the checks start a turn. An eligible plain owner message needs no mention. Reason: not stated in the code.

## Button taps (`POST /api/slack/interactions`)

- A bad signature returns `401`. A missing or invalid `payload` returns `400`. Reason: the signature proves that Slack sent the request.
- When `SLACK_ALLOWED_USER_ID` is set and differs from the tapping user, the route ignores the tap. Reason: not stated in the code.
- When `SLACK_ALLOWED_USER_ID` is unset or blank, the legacy prefixes run for any tapping user. Reason: the plan leaves the legacy check unchanged.
- The `energy_pick` and `unstick_me` prefixes run only when `SLACK_ALLOWED_USER_ID` is set and matches the tapping user. Otherwise they do nothing. Reason: these prefixes start a manager agent turn, which can return the owner's task data in the channel.
- Each action runs in the background in the order sent. A failed action logs an error and does not stop the next action. Reason: not stated in the code.
- Each reply goes to the thread of the tapped message: `message.thread_ts`, or `message.ts` when no thread exists. Reason: not stated in the code.
- An action prefix with no handler does nothing. Reason: not stated in the code.

| Prefix         | Argument          | What it does                                                                                                           | Reply in the thread                                              |
| -------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `hitl_approve` | Pending action id | Approves the pending action. The action runs after approval.                                                           | Status note. A conflict or a missing action gets its own note.   |
| `hitl_reject`  | Pending action id | Rejects the pending action.                                                                                            | `❌ Đã bỏ qua đề xuất`. A conflict gets its own note.            |
| `task_done`    | Item id           | Sets the item `status` to `done` and `completedAt` to now.                                                             | `🎉 Tuyệt vời!`. A missing item logs an error and gets no reply. |
| `task_slip`    | Item id           | Creates a reschedule pending action for the next UTC day at 09:00 UTC. The item changes only on approval.              | A proposal card. A missing item creates nothing.                 |
| `energy_pick`  | `1`, `2` or `3`   | Runs one AI turn that prompts for one main task and one light alternative at that energy. Needs the owner check below. | The AI reply. Other values do nothing.                           |
| `unstick_me`   | Item id           | Runs one AI turn that prompts for help to unstick the named item. Needs the owner check below.                         | The AI reply. A missing item does nothing.                       |
| `mood_set`     | `1` to `5`        | Sets the mood of today's daily Review. It creates an `in_progress` Review when none exists.                            | `💜 Đã ghi nhận tâm trạng hôm nay`.                              |
| `slip_reason`  | Reason key        | Saves the reason label in user memory under `recent_slip_reason`. An unknown key saves the raw key.                    | `🌿 Cảm ơn bạn đã chia sẻ`.                                      |

- The reason for each legacy row, from `hitl_approve` to `slip_reason`: not stated in the code. The two AI rows give their reasons in the sections below.

### Energy and Unstick Me turns

- A tap on `energy_pick:<n>` or `unstick_me:<itemId>` runs one AI turn in the thread of the briefing message. Reason: the owner can reply in that thread and continue the same conversation.
- The energy prompt asks the manager agent for one main task and one light alternative at that energy. Reason: the prompt states the help the owner asks for.
- The energy prompt is meant to reach the `suggestNextTask` tool. The prompt text does not name the tool. Reason: the tool text says energy adjusts intensity only.
- The Unstick Me prompt is meant to reach the `unstickMe` tool. It names the item title and id, and it does not name the tool. Reason: the item id is the target the tool needs.
- The handlers send only prompt text to the normal model turn. They do not force a tool choice or tool arguments. Reason: the model chooses the tools inside the turn.
- The energy value is part of the prompt text, `Năng lượng của mình lúc này: <n>/3`. The turn stores that text as a user message in the conversation. Reason: the turn stores every user message as conversation text.
- The tap handler writes no structured energy record and no CheckIn record. Reason: a separate CheckIn feature, which is planned, owns check-in storage.
- The tap handlers write no Item, Review or CheckIn data themselves. Writes happen only through tools that the model calls inside the turn. Reason: the AI tools are the only write path.
- An energy value other than `1`, `2` or `3`, such as `energy_pick:7`, does nothing and starts no turn. Reason: the handler accepts only the three energy values.
- Unstick Me with a missing item does nothing. Reason: not stated in the code.

## Messages with buttons

### Morning briefing

`buildMorningBriefingBlocks` builds the 07:30 briefing. It contains these parts in order:

1. A header, an intro line, and up to five tasks in the "Việc hôm nay" section.
2. When tasks exist, one actions block for the first task: `✓ Xong` (`task_done`), `Dời nhẹ` (`task_slip`) and `🧗 Gỡ kẹt` (`unstick_me`). When no task exists, a text line says the list is empty. Reason: not stated in the code.
3. One energy section, `Năng lượng sáng nay? (tuỳ chọn)`, and one actions block. The buttons are `🪫 Đuối` (`energy_pick:1`), `🙂 Vừa` (`energy_pick:2`) and `⚡ Sung` (`energy_pick:3`). The block appears in both cases. Reason: the energy pick is optional, as the section label says.
4. Reminders, overdue tasks, habits, cash flow, pending proposals and the dashboard link.

- The midday, evening and weekly messages have no energy or Unstick Me button. Reason: not stated in the code.

### Proposal cards

`buildProposalCardBlocks` builds the card for each pending action. It contains:

- A section with the action label, the summary and a short preview.
- The `Duyệt & Thực thi` button (`hitl_approve:<id>`, primary style).
- The `Bỏ qua` button (`hitl_reject:<id>`, danger style).
- The `Mở trên Web` link button (`hitl_open:<id>`). It opens `<base>/app?view=dashboard&action=<id>`. Reason for the three buttons and the link: the owner decides each pending action in Slack or on the web.

- The preview covers five action types: `decompose_goal`, `time_block`, `reschedule`, `budget_update` and `batch_create`. Other types show the summary only. Reason: not stated in the code.
- The section text stops at 2,800 characters. Reason: not stated in the code.
- `buildResolvedProposalBlocks` replaces the buttons after a decision. It shows the status, the actor and a `Xem trong Life OS` link. Reason: not stated in the code.

## App links

`getAppBaseUrl` in `src/lib/slack/blocks.ts` picks the base URL in this order:

1. `APP_BASE_URL`, trimmed, with trailing `/` removed.
2. `https://` + `VERCEL_PROJECT_PRODUCTION_URL`, trimmed, with trailing `/` removed.
3. `http://localhost:3000`.

- `VERCEL_URL` is never read. Reason: it is the per-deployment URL, which can sit behind Vercel Deployment Protection. The production domain is stable.
- The status endpoint, `GET /api/slack/status` in `src/routes/api/slack/status.ts`, picks its base in this order: `APP_BASE_URL`, then the request origin when it is not `null`, then `getAppBaseUrl`. Reason: not stated in the code.
- The status URLs are `<base>/api/slack/events` and `<base>/api/slack/interactions`. Reason: not stated in the code.
- The block builders take an optional `appBaseUrl`. A builder uses `appBaseUrl` when the caller passes it, and otherwise calls `getAppBaseUrl`. Reason: not stated in the code.
- The cron route passes no `appBaseUrl`, so cron block links use the `getAppBaseUrl` order. Reason: not stated in the code.

## Client functions

- `isSlackConfigured()` returns true when `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` are both set. Reason: not stated in the code.
- `getSlackClient()` returns `null` when no token is set. It keeps one client for each token value. Reason: not stated in the code.
- `postSlackMessage` returns `null` when no client exists. Reason: not stated in the code.
- `postSlackMessage` uses `thread_ts` only when the caller passes `threadTs`. Reason: not stated in the code.
- `postSlackMessage` does not catch Slack API errors. The caller handles them. Reason: not stated in the code.
- `updateSlackProposalMessage` is best effort. It logs a warning on failure and does not throw. Reason: not stated in the code.

## Invariants

- With no intent var set, Slack works as it did before the intent channels. Reason: the owner sets the vars once, and an unset var changes nothing.
- An `app_mention` in a configured intent channel never starts a turn. Reason: the `message` event carries the same mention.
- The events route ignores every event when the owner id is unset. Reason: not stated in the code.
- The energy and Unstick Me handlers start a turn only for the owner, with `SLACK_ALLOWED_USER_ID` set. Reason: a non-owner turn can return the owner's task data.
- The energy and Unstick Me handlers write no data. Reason: the AI tools inside the turn do the writes.
- A reply stays in the source channel and thread. Reason: not stated in the code.

## Open questions

- `src/routes/api/slack/interactions.ts:71-74`: when `SLACK_ALLOWED_USER_ID` is unset, the owner check passes every tapping user for the legacy prefixes. `events.ts:69-76` ignores every event in the same case. The code does not state why the two routes differ. This existed before the intent channels. The plan leaves it unchanged.
- `src/routes/api/slack/events.ts:95-98`: the app_mention guard drops a mention in a configured intent channel. If the owner does not subscribe `message.channels`, that mention gets no reply. The owner setup lists the subscription.
- `src/routes/api/slack/interactions.ts:113-116`: a failed `hitl_approve` or `hitl_reject` gets no reply and no log, unless it is a conflict or an approve with a missing action. The code does not state why.
- `src/routes/api/slack/interactions.ts:133-134`: `task_slip` takes the next day from the UTC date. The owner timezone is not used. A tap near UTC midnight can give a different local day. The code does not state why.
- `VERCEL_PROJECT_PRODUCTION_URL`: this doc does not confirm whether Vercel sets it to a custom domain. `APP_BASE_URL` covers that case.

## Related decisions

- `docs/decisions/2026-12-13-slack-intent-channels-by-env.md`

## Tests

- `src/__tests__/slack-channels.test.ts` covers the intent mapping, the outbound channel order and `getAppBaseUrl`.
- `src/__tests__/slack-events.test.ts` covers the events route, the intent notes and the `app_mention` guard.
- `src/__tests__/slack-blocks.test.ts` covers the morning briefing buttons and the unique `action_id` values.
- `src/__tests__/slack-interactions.test.ts` covers the energy and Unstick Me handlers and the owner check.
- `src/__tests__/agent.test.ts` covers the system prompt with and without a channel note.
