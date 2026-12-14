# Onboarding

The onboarding domain guides a new owner through four setup checks in one dialog. It confirms the timezone, checks the AI key, sends a Slack test, and starts a first 2-minute task. The dialog opens until the owner completes it once.

## Terms

- **Onboarding dialog**: the modal that shows the four steps. It is `OnboardingFlow`.
- **Completion**: the stored time when the owner finishes or closes the dialog. It is `prefs.onboardedAt`.
- **Step**: one of the four screens. The dialog shows them in order.

## Entry points

| Entry point | Path | Role |
| --- | --- | --- |
| Onboarding dialog | `src/components/life-os/onboarding-flow.tsx` | Renders the steps and saves completion. |
| Shell mount | `src/components/life-os/shell.tsx` | Mounts the dialog for every signed-in view. |
| AI check | `POST /api/ai/check` (`src/routes/api/ai/check.ts`) | Sends one small AI request. |
| Slack test | `POST /api/slack/test` (`src/routes/api/slack/test.ts`) | Sends one Slack message. |
| Preferences | `PATCH /api/preferences` | Saves `timezone` and `onboardedAt`. |

## When the dialog opens

The dialog opens when all three conditions are true:

1. The preferences load without error.
2. `prefs.onboardedAt` is empty.
3. The owner did not close the dialog in this page session.

- Reason: not stated in the code.

## Steps

1. **Timezone.** The owner picks the browser timezone or another timezone. The step saves `timezone` with `PATCH /api/preferences`, then applies the saved value with `applyHydratedPreferences`.
2. **AI check.** The dialog calls `POST /api/ai/check` once when the step mounts. A failed check shows a Retry action.
3. **Slack test.** The owner sends one test message with `POST /api/slack/test`. The step does not send until the owner clicks "Send test".
4. **First task.** The owner starts a 2-minute focus on a suggested task or a typed task. A typed task is created with 2 minutes.

Each step has a "Skip step" action. The owner can continue without any integration.

## Contracts

### `POST /api/ai/check`

- The route returns HTTP 200 in every case.
- A successful check returns `{ ok: true, provider, model }`.
- A failed check returns `{ ok: false, reason }`. A generic error reason is at most 300 characters. A configuration error returns its message in full.
- Reason: not stated in the code.

### `POST /api/slack/test`

- The route returns HTTP 200 with `{ ok, ...SlackStatus }`.
- `SlackStatus` has the fields of `GET /api/slack/status`: `configured`, `hasBotToken`, `hasSigningSecret`, `hasAllowedUser`, `eventsUrl` and `interactionsUrl`.
- `ok` is `true` when the Slack API accepts the message. `ok` is `false` otherwise.
- A Slack API error returns HTTP 200 with `ok: false`. A missing bot token or target channel also returns `ok: false`, and sends nothing.
- Reason: not stated in the code.

### Slack missing set

- After a failed test, the step lists `Bot Token` when `hasBotToken` is false.
- After a failed test, the step lists `Allowed User` when `hasAllowedUser` is false.
- The signing secret is not in the list.
- Reason: not stated in the code.

### Completion

- The dialog saves `onboardedAt` with the current time when the owner finishes or closes it.
- Closing from any step saves completion.
- The Skip step action on the last step also saves completion.
- Reason: not stated in the code.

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

- The dialog lists the timezones from `SUPPORTED_TIMEZONES` in `src/lib/ai/timezone.ts`. It adds the browser timezone when the list lacks it.
  - Reason: not stated in the code.
- The server accepts only IANA timezones that `isValidIanaTimezone` validates.
  - Reason: not stated in the code.
- No consent step exists.
  - Reason: see `docs/decisions/2026-12-14-no-consent-step-single-user.md`.

## Related

- Habits and the timezone rule: `docs/specs/habits.md`.
- Slack setup: `docs/specs/slack.md`.
