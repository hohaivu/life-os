# Finance commitments are Item metadata

## Context

Subscriptions and installments must persist across months. They need a due date and a payment state. The options are new Prisma tables or finance Items with metadata.

## Decision

Store each subscription and each installment as a finance `Item`. Set `metadata.kind` to `subscription` or `installment`. Use `Item.dueDate` for the next payment and `Item.startDate` for the first installment payment.

## Consequence

No Prisma schema or migration change is needed. The scheduler and the Item CRUD handle the rows. The database does not check the metadata fields. The finance tools validate input before a write. The generic Item routes validate installment metadata on write.
