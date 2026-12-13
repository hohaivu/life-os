# Safe-to-Spend uses one manual balance anchor

## Context

Safe-to-Spend needs the current cash position. Transactions have no account picker, so the app cannot place each transaction on one account. Bank sync is out of scope.

## Decision

The user enters account balances. The engine uses the latest `balanceAsOf` of the included accounts as one anchor. Income, expense, and saving transactions after the anchor change the result. Only an account write that includes `balance` moves `balanceAsOf`.

Bill-split repayments follow this anchor rule:

- When the original bill is dated at or before `balanceAsOf` and the repayment arrives after `balanceAsOf`, the app logs a new `income` transaction. The original expense stays unchanged.
- When the original bill is dated after `balanceAsOf`, no anchor applies, or the repayment arrives at or before `balanceAsOf`, the app lowers the original expense. It creates no `income` transaction.

## Consequence

- The setup editor saves all balances in one save, so the anchor stays clear.
- A balance changed outside the app does not move `balanceAsOf`.
- A repayment for a pre-anchor fronted bill raises Safe-to-Spend, because the updated balance already reflects the fronted expense.
- A repayment for a post-anchor fronted bill lowers the expense once, so Safe-to-Spend does not count it twice.
- Upgrade path: per-account anchors, when transactions get an account picker.
