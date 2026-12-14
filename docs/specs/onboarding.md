# Onboarding

The onboarding domain guides a new owner through four setup steps in one dialog. The steps confirm the timezone, check the AI connection, send a Slack test, and start one 2-minute task. The dialog opens until the owner completes it once.

## Terms

- **Onboarding dialog**: the modal that shows the four steps. It is `OnboardingFlow`.
- **Completion**: the stored time when the owner finishes or closes the dialog. It is `prefs.onboardedAt`.
- **Step**: one of the four screens. The dialog shows them in order.
- **Default Slack destination**: the channel named by `SLACK_DEFAULT_CHANNEL_ID`. Without that variable, it is the direct message to `SLACK_ALLOWED_USER_ID`.

## Entry points

| Entry point       | Path                                                    | Role                                                      |
| ----------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| Onboarding dialog | `src/components/life-os/onboarding-flow.tsx`            | Renders the steps and saves completion.                   |
| Shell mount       | `src/components/life-os/shell.tsx`                      | Mounts the dialog for every signed-in view.               |
| AI check          | `POST /api/ai/check` (`src/routes/api/ai/check.ts`)     | Sends one small AI request.                               |
| Slack test        | `POST /api/slack/test` (`src/routes/api/slack/test.ts`) | Sends one Slack message to the default Slack destination. |
| Preferences       | `PATCH /api/preferences`                                | Saves `timezone` and `onboardedAt`.                       |

## When the dialog opens

The dialog opens when all three conditions are true:

1. The preferences load without error.
2. `prefs.onboardedAt` is empty.
3. The owner did not close the dialog in this page session.

- An existing account sees the dialog once, because its `onboardedAt` is empty.
  - Reason: the plan assumes the existing owner account sees it once.
- Reason for the three conditions: not stated in the code.

## Steps

1. **Timezone.** The step shows the browser timezone when `isValidIanaTimezone` accepts it. The owner picks it, or picks another timezone. The step saves `timezone` with `PATCH /api/preferences`, then applies the saved value with `applyHydratedPreferences`.
2. **AI check.** The dialog calls `POST /api/ai/check` once when the step mounts. A Retry action runs the check again. The copy depends on the failure reason, as described under the AI check contract.
3. **Slack test.** The owner sends one test message with `POST /api/slack/test`. The step does not send until the owner clicks "Send test". The step text names the default Slack destination.
4. **First task.** The step offers up to two suggestions from `GET /api/next-task`: the `main` task and the `light` task, without duplicates. The owner can type a task instead. A typed task is created with 2 minutes.
   - Start 2-minute focus starts a custom 2-minute focus timer on the task, starts the timer, and opens the Focus view. Then the dialog completes onboarding.
   - If saving the typed task fails, the step shows "Task not saved, so focus did not start. Try again." The typed text stays. The timer does not start, and the dialog stays open.

Each step has a "Skip step" action. The AI and Slack steps also have a Continue action. The owner can continue without any integration.

## Contracts

### `POST /api/ai/check`

- The route returns HTTP 200 in every case.
- The route sends one short prompt with `maxOutputTokens` 16.
  - Reason: the code comment states that the OpenAI Responses API rejects a lower limit.
- A successful check returns `{ ok: true, provider, model }`.
- A configuration error returns `{ ok: false, reason }` with the error message in full.
- Any other error returns `{ ok: false, reason }` with the error message cut to 300 characters.
  - Reason for the 300-character cut: not stated in the code.
- The route never writes the API key into its response.
- The route does not scrub provider error text. Only the 300-character cut limits it.
  - Reason: not stated in the code.

#### AI failure copy

The step chooses the badge and the text from the words in `reason`. It checks `disabled` first, then `api key`.

| Reason contains | Badge         | Text                                                   |
| --------------- | ------------- | ------------------------------------------------------ |
| `disabled`      | AI turned off | Turn on AI features in Settings, then retry.           |
| `api key`       | No API key    | Add a key in Settings › AI, then retry.                |
| Any other text  | Not connected | Check your key and model in Settings › AI, then retry. |

- Every text ends with "You can continue without AI."
- Reason for the text match: not stated in the code.

### `POST /api/slack/test`

- The route returns HTTP 200 with `{ ok, ...SlackStatus }`.
- `SlackStatus` has the fields of `GET /api/slack/status`: `configured`, `hasBotToken`, `hasSigningSecret`, `hasAllowedUser`, `eventsUrl` and `interactionsUrl`.
- The route passes no channel, so the default Slack destination applies.
  - Reason: the plan reuses the default channel resolution and adds no channel logic.
- `ok` is `true` when the Slack API accepts the message. `ok` is `false` otherwise.
- A Slack API error returns HTTP 200 with `ok: false`.
  - Reason: not stated in the code.
- A missing bot token or target channel returns `ok: false`, and sends nothing.

#### Slack missing set

The step lists a variable name for each missing item:

- `SLACK_BOT_TOKEN` appears when `hasBotToken` is false.
- `SLACK_ALLOWED_USER_ID` appears when `hasAllowedUser` is false.
- The signing secret is not in the list.
- `SLACK_DEFAULT_CHANNEL_ID` is not in the list.
- Reason: not stated in the code.

The step text depends on the list:

- With missing items, the text says "Set these in the server environment, then retry."
- Without missing items, the text says "Slack did not accept the message. Check the bot setup, then retry."
- Both texts end with "You can continue without Slack."

### Completion

- The dialog saves `onboardedAt` with the current time when the owner finishes or closes it.
- Closing from any step saves completion.
- The Skip step action on the last step also saves completion.
- Completion saves once. A second close does nothing.
- Reason: completion lives on the server, so it holds across browsers. Source: owner report §6.6.

### Timezone save failure

- A failed timezone save shows no error. The step still moves to the next step.
- Reason: not stated in the code.

## Timezone sync

- The timezone step writes through the mutation and applies the response with `applyHydratedPreferences`.
- `applyHydratedPreferences` sets the store timezone when the saved value differs from it.
- When the caller passes a query client, `applyHydratedPreferences` also invalidates the habit day queries.
- The step does not wait for the save. It moves to the next step at once.
- Reason: the step unmounts on `onNext()` before the save settles.

## Invariants

- The dialog lists the timezones from `SUPPORTED_TIMEZONES` in `src/lib/ai/timezone.ts`. It adds the saved timezone when the list lacks it. It adds the browser timezone when the list lacks it.
  - Reason: not stated in the code.
- Settings starts from `SUPPORTED_TIMEZONES`. It adds the saved timezone when the list lacks it, as the dialog does.
  - Reason: the plan requires one shared list. The fallback is repeated in both places.
- The dialog preselects the browser timezone only when `isValidIanaTimezone` accepts it.
  - Reason: not stated in the code.
- The server accepts only IANA timezones that `isValidIanaTimezone` validates.
  - Reason: not stated in the code.
- No consent step exists.
  - Reason: see `docs/decisions/2026-12-14-no-consent-step-single-user.md`.

## Related

- Habits and the timezone rule: `docs/specs/habits.md`.
- Slack environment variables: `.env.example`.
