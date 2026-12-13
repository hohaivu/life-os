# Clean Slate is offered, never automatic

## Context

Soft tasks pile up past their dates. A pile of old dates makes the owner feel late, and the owner asked for no judgment in the UI.

## Decision

- Clean Slate shows an offer. It never runs on its own.
- The offer appears after 3 or more days away, or after 5 or more slipped soft tasks.
- The owner sees a preview before apply.
- Apply clears old soft dates. Undo restores them in one tap.
- Clean Slate never changes a real deadline.
- Dismiss hides the offer for 3 days.

## Consequence

- Old soft dates stay until the owner applies the offer.
- The owner keeps full control of the list.
- Automatic cleanup is not built. Reason: the owner rejected automatic moves.
