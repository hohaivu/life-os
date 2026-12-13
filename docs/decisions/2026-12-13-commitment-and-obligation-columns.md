# Commitment and obligation columns

## Context

Real obligations, such as a hard deadline or a promise to a person, were stored as free text or not stored. The assistant could move them without the owner seeing the cost.

## Decision

- The items table gets `hardDeadline` (boolean, default `false`) and `promisedTo` (text, optional).
- The items table gets a `commitment` value with four states: `idea`, `want`, `commit`, and `scheduled`.
- Quick capture defaults to `idea`, except when `status` is `active` and `commitment` is omitted.
- Activating an `idea` item (`status: "active"`) without an explicit `commitment` promotes it to `commit`.
- Every write runs `normalizeObligationFields`.
- The assistant asks the owner before it changes an obligation field.

## Consequence

- Obligations use real columns, so queries and the chips read them directly.
- Items written before this change need the migration backfill rules. Reason: the backfill rules are in the migration, not this decision.
- The assistant cannot move a real deadline without owner confirmation.
