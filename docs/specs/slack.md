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

| Entry point                          | Code                                             | Purpose                                                                 |
| ------------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `POST /api/slack/events`             | `src/routes/api/slack/events.ts`                 | Receives Slack messages and mentions. Starts one AI turn for each one.  |
| `POST /api/slack/interactions`       | `src/routes/api/slack/interactions.ts`           | Receives button taps. Runs one handler for each button.                 |
| Agent turn                           | `src/lib/slack/agent-turn.ts` (`runSlackAgentTurn`) | Runs the manager agent, posts the reply and posts proposal cards.    |
| Intent channels                      | `src/lib/slack/channels.ts`                      | Maps a channel id to an intent and holds the intent prompt notes.       |
| Outbound client                      | `src/lib/slack/client.ts`                        | Posts messages, picks the default channel and updates proposal cards.   |
| Block builders                       | `src/lib/slack/blocks.ts`                        | Builds the Block Kit messages and `getAppBaseUrl`.                      |

## Environment variables

Slack config uses env vars only. No Slack setting exists in the stored preferences.

| Variable                        | Required        | Purpose                                                                                  |
| ------------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| `SLACK_BOT_TOKEN`               | Yes             | Bot token for every Slack API call. Without it, no message posts.                        |
| `SLACK_SIGNING_SECRET`          | Yes             | Checks the signature of each request from Slack.                                         |
| `SLACK_ALLOWED_USER_ID`         | Yes             | The owner's Slack user id. The events route ignores other users.                         |
| `SLACK_DEFAULT_CHANNEL_ID`      | No              | Outbound channel after `SLACK_TODAY_CHANNEL_ID`. Unset means the owner DM.               |
| `SLACK_TODAY_CHANNEL_ID`        | No              | The #today channel. Outbound default. Unset means no change.                             |
| `SLACK_DUMP_CHANNEL_ID`         | No              | The #dump channel. Unset means no intent note for #dump.                                 |
| `SLACK_FINANCE_CHANNEL_ID`      | No              | The #finance channel. Unset means no intent note for #finance.                           |
| `SLACK_WINS_CHANNEL_ID`         | No              | The #wins channel. Unset means no intent note for #wins.                                 |
| `APP_BASE_URL`                  | Recommended     | The app base for links, such as `https://<production domain>`. No trailing slash.        |
| `VERCEL_PROJECT_PRODUCTION_URL` | Set by Vercel   | The production host with no scheme. The owner does not set it. Used when `APP_BASE_URL` is empty. |

### Owner setup on Vercel

The owner sets these in Vercel under Project, Settings, Environment Variables, for Production:

1. `APP_BASE_URL` = `https://<production domain>`. Reason: links then open the production domain.
2. `SLACK_TODAY_CHANNEL_ID`, `SLACK_DUMP_CHANNEL_ID`, `SLACK_FINANCE_CHANNEL_ID` and `SLACK_WINS_CHANNEL_ID`. Each value is the channel id from the channel's About panel. Each one is optional.
3. Redeploy the app after saving. Reason: not stated in the code.

The owner also sets these in the Slack app, not in Vercel:

- Create the four channels and run `/invite @<bot>` in each one.
- Subscribe the bot events `message.channels`, and `message.groups` for private channels.
- Add the scopes `channels:history`, and `groups:history` for private channels.
- Reinstall the Slack app when Slack asks.

## Outbound messages

- A message with no explicit channel goes to the first match of: `SLACK_TODAY_CHANNEL_ID`, `SLACK_DEFAULT_CHANNEL_ID`, then the owner DM.
- The owner DM opens with `SLACK_ALLOWED_USER_ID`. It is the last fallback.
- An explicit `channel` argument always wins over the default.
- When no target resolves, `postSlackMessage` logs a warning and returns `null`.
- Every cron message uses this default. Reason: all daily messages belong in #today.
- The cron route in `src/routes/api/cron/$job.ts` passes no `channel`. Every cron message uses the default.

## Intent channels (inbound)

The owner sends a message in an intent channel. The events route runs an AI turn for it. The intent adds one line to the system prompt. Reason: the intent changes only the AI instructions, so the AI tools stay the only write path.

| Intent   | Env var                    | Prompt note the AI receives                                                                 |
| -------- | -------------------------- | ------------------------------------------------------------------------------------------- |
| `today`  | `SLACK_TODAY_CHANNEL_ID`   | None. The turn gets no extra line.                                                          |
| `dump`   | `SLACK_DUMP_CHANNEL_ID`    | Split the text into items. Capture each item as an `idea` with `quickCaptureItem`. Log money with `logFinanceTransaction`. Do not set a deadline or a commitment. |
| `finance`| `SLACK_FINANCE_CHANNEL_ID` | Treat the text as a transaction and log it with `logFinanceTransaction`. Ask one question when the amount or unit is unclear. |
| `wins`   | `SLACK_WINS_CHANNEL_ID`    | Save the text with `manageJournal` action `create`. The title starts with `🎉 Win:`. Reply with one short congratulation. |

- The notes are instructions to the AI. The code does not check the AI result against them.
- A message in a DM, or in a channel with no intent var, gets no note. Reason: an unset intent changes nothing.
- Each note is an exact string in `SLACK_INTENT_NOTES`. The note text is the only intent behaviour.
- The prompt adds the note just before the long-term memory section. Reason: not stated in the code.

### Replies

- Each AI reply goes into a thread of the source message. The thread is `thread_ts`, or `ts` when no thread exists.
- A reply goes only to the source channel and the source thread. Reason: not stated in the code.
- The turn posts a proposal card for each pending action in the same thread. Reason: not stated in the code.
- When the turn fails, the app posts `⚠️ Xin lỗi, mình gặp sự cố khi xử lý yêu cầu này:` with the error text. The app ignores a failure of this post. Reason: not stated in the code.

## Inbound events (`POST /api/slack/events`)

The route checks each request in this order:

1. A request with an `x-slack-retry-num` header returns `ok` with `ignored: retry`. Reason: not stated in the code.
2. A request with a bad signature returns `401`. Reason: the signature proves that Slack sent the request.
3. A request with invalid JSON returns `400`.
4. A `url_verification` request returns its `challenge`. Reason: not stated in the code.
5. A bot message, a subtype other than `file_share`, or a type other than `message` or `app_mention` returns `ok` and does no work. Reason: not stated in the code.
6. When `SLACK_ALLOWED_USER_ID` is unset or blank, the route ignores the event. Reason: not stated in the code.
7. When the event user is not the owner, the route ignores the event.
8. Mention tags such as `<@U123>` are removed from the text. An empty text is ignored.
9. A message with no channel or no `ts` is ignored.
10. An `app_mention` in a configured intent channel is ignored with `duplicate_mention`. Reason: the same mention also arrives as a `message` event in a subscribed channel.
11. Any other event starts `runSlackAgentTurn` in the background and returns `ok`.

- Every owner message that the bot receives starts a turn. This includes messages with no mention. Reason: not stated in the code.

## Button taps (`POST /api/slack/interactions`)

- A bad signature returns `401`. A missing or invalid `payload` returns `400`.
- When `SLACK_ALLOWED_USER_ID` is set and differs from the tapping user, the route ignores the tap.
- Each action runs in the background in the order sent. A failed action logs an error and does not stop the next action.
- Each reply goes to the thread of the tapped message: `message.thread_ts`, or `message.ts` when no thread exists.
- An action prefix with no handler does nothing.

| Prefix          | Argument               | What it does                                                                                      | Reply in the thread                                              |
| --------------- | ---------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `hitl_approve`  | Pending action id      | Approves the pending action. The action runs after approval.                                      | Status note. A conflict or a missing action gets its own note.   |
| `hitl_reject`   | Pending action id      | Rejects the pending action.                                                                       | `❌ Đã bỏ qua đề xuất`. A conflict gets its own note.             |
| `task_done`     | Item id                | Sets the item `status` to `done` and `completedAt` to now.                                        | `🎉 Tuyệt vời!`. A missing item logs an error and gets no reply. |
| `task_slip`     | Item id                | Creates a reschedule pending action for the next UTC day at 09:00 UTC. The item changes only on approval. | A proposal card. A missing item creates nothing.          |
| `energy_pick`   | `1`, `2` or `3`        | Runs one AI turn that asks for one main task and one light alternative at that energy.           | The AI reply. Any other argument does nothing.                   |
| `unstick_me`    | Item id                | Runs one AI turn that names the item title and id and asks for help to unstick it.               | The AI reply. A missing item does nothing.                       |
| `mood_set`      | `1` to `5`             | Sets the mood of today's daily Review. It creates an `in_progress` Review when none exists.       | `💜 Đã ghi nhận tâm trạng hôm nay`.                              |
| `slip_reason`   | Reason key             | Saves the reason label in user memory under `recent_slip_reason`. An unknown key saves the raw key. | `🌿 Cảm ơn bạn đã chia sẻ`.                                      |

### Energy and Unstick Me turns

- An energy tap runs the `suggestNextTask` tool with the energy value. Reason: the tool uses energy to set the intensity only. It keeps the main task.
- An Unstick Me tap runs the `unstickMe` tool for the named item. Reason: the item id gives the tool its target.
- Each tap runs one AI turn in the briefing's thread. Reason: the owner can reply in the thread and continue the same conversation.
- Both handlers write no data themselves. Writes happen only through the AI tools inside the turn.
- A tap saves no check-in and stores no energy value. The energy value appears only in the turn message text. Reason: the check-in feature owns check-in storage.
- Invalid energy values, such as `energy_pick:7`, do nothing. Reason: the handler accepts only integers from 1 to 3.
- A missing item does nothing for Unstick Me. Reason: not stated in the code.

## Messages with buttons

### Morning briefing

`buildMorningBriefingBlocks` builds the 07:30 briefing. It contains these parts in order:

1. A header, an intro line, and up to five tasks in the "Việc hôm nay" section.
2. When tasks exist, one actions block for the first task: `✓ Xong` (`task_done`), `Dời nhẹ` (`task_slip`) and `🧗 Gỡ kẹt` (`unstick_me`). When no task exists, a text line says the list is empty.
3. One energy section, `Năng lượng sáng nay? (tuỳ chọn)`, and one actions block. The buttons are `🪫 Đuối` (`energy_pick:1`), `🙂 Vừa` (`energy_pick:2`) and `⚡ Sung` (`energy_pick:3`). The block appears in both cases.
4. Reminders, overdue tasks, habits, cash flow, pending proposals and the dashboard link.

- The midday, evening and weekly messages have no energy or Unstick Me button. Reason: not stated in the code.

### Proposal cards

`buildProposalCardBlocks` builds the card for each pending action. It contains:

- A section with the action label, the summary and a short preview.
- The `Duyệt & Thực thi` button (`hitl_approve:<id>`, primary style).
- The `Bỏ qua` button (`hitl_reject:<id>`, danger style).
- The `Mở trên Web` link button (`hitl_open:<id>`). It opens `<base>/app?view=dashboard&action=<id>`.

- The preview covers five action types: `decompose_goal`, `time_block`, `reschedule`, `budget_update` and `batch_create`. Other types show the summary only. Reason: not stated in the code.
- The section text stops at 2,800 characters. Reason: not stated in the code.
- `buildResolvedProposalBlocks` replaces the buttons after a decision. It shows the status, the actor and a `Xem trong Life OS` link.

## App links

`getAppBaseUrl` in `src/lib/slack/blocks.ts` picks the base URL in this order:

1. `APP_BASE_URL`, trimmed, with trailing `/` removed.
2. `https://` + `VERCEL_PROJECT_PRODUCTION_URL`, trimmed, with trailing `/` removed.
3. `http://localhost:3000`.

- `VERCEL_URL` is never read. Reason: it is the per-deployment URL, which can sit behind Vercel Deployment Protection. The production domain is stable.
- Every block link and the Slack status URLs use this base. Reason: not stated in the code.

## Client functions

- `isSlackConfigured()` returns true when `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` are both set. Reason: not stated in the code.
- `getSlackClient()` returns `null` when no token is set. It keeps one client for each token value. Reason: not stated in the code.
- `postSlackMessage` returns `null` when no client exists. Reason: not stated in the code.
- `postSlackMessage` uses `thread_ts` only when the caller passes `threadTs`.
- `postSlackMessage` does not catch Slack API errors. The caller handles them. Reason: not stated in the code.
- `updateSlackProposalMessage` is best effort. It logs a warning on failure and does not throw. Reason: not stated in the code.

## Invariants

- With no intent var set, Slack works as it did before the intent channels. Reason: the owner sets the vars once, and an unset var changes nothing.
- An `app_mention` in a configured intent channel never starts a turn. Reason: the `message` event carries the same mention.
- The events route ignores every event when the owner id is unset. Reason: not stated in the code.
- The energy and Unstick Me handlers write no data. Reason: the AI tools inside the turn do the writes.
- A reply stays in the source channel and thread. Reason: not stated in the code.

## Open questions

- `src/routes/api/slack/interactions.ts:71-74`: when `SLACK_ALLOWED_USER_ID` is unset, the owner check passes every tapping user. `events.ts:69-76` ignores every event in the same case. The code does not state why the two routes differ. This existed before the intent channels. The plan leaves it unchanged.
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
