# Safe-to-Spend uses one manual balance anchor

## Context

Safe-to-Spend needs the current cash position. Transactions have no account picker, so the app cannot place each transaction on one account. Bank sync is out of scope.

## Decision

The user enters account balances. The engine uses the latest `balanceAsOf` of the included accounts as one anchor. Income, expense, and saving transactions after the anchor change the result. Only an account write that includes `balance` moves `balanceAsOf`.

## Consequence

- The setup editor saves all balances in one save, so the anchor stays clear.
- A balance changed outside the app does not move `balanceAsOf`.
- Upgrade path: per-account anchors, when transactions get an account picker.
