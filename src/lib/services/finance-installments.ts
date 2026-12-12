import { parseItemMetadata, parseJsonObject } from "@/lib/api";
import { db } from "@/lib/db";
import {
  INSTALLMENT_AMOUNT_PRECISION_ERROR,
  MAX_FINANCE_DECIMAL_AMOUNT,
  buildInstallmentFields,
  hasLedgerDecimalPrecision,
  installmentState,
  isInstallmentMeta,
  payInstallment,
  resolveFinanceCurrency,
  toFinanceNumber,
} from "@/lib/finance-commitments";
import {
  FINANCE_ITEM_SELECT,
  findFinanceItem,
  resolveUserCurrency,
  serializeInstallmentItem,
} from "@/lib/services/finance";
import { itemMetadataSchema } from "@/lib/validators";
import type { FinanceInstallmentItem, FinanceMetadata, ItemMetadata } from "@/types/life-os";

export class FinanceServiceError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "FinanceServiceError";
    this.status = status;
  }
}

export interface PayInstallmentItemInput {
  id?: string;
  title?: string;
  logTransaction?: boolean;
  occurredAt?: Date | string;
  expectedPaidCount?: number;
  defaultCurrency?: string;
  userId?: string;
}

export interface PayInstallmentItemResult {
  installment: FinanceInstallmentItem;
  transactionId: string | null;
}

/**
 * Atomically mark one installment period paid and optionally create its `"Trả góp"` expense
 * transaction inside a single database transaction with optimistic concurrency protection.
 */
export async function payInstallmentItem(
  opts: PayInstallmentItemInput,
): Promise<PayInstallmentItemResult> {
  let occurredAt = new Date();
  if (opts.occurredAt !== undefined) {
    const parsed =
      opts.occurredAt instanceof Date
        ? new Date(opts.occurredAt.getTime())
        : new Date(opts.occurredAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new FinanceServiceError("Invalid occurredAt date", 400);
    }
    occurredAt = parsed;
  }

  const resolvedDefaultCurrency = opts.defaultCurrency ?? (await resolveUserCurrency(opts.userId));

  return db.$transaction(async (tx) => {
    const found = await findFinanceItem("installment", { id: opts.id, title: opts.title }, tx);
    if (!found) {
      throw new FinanceServiceError("Installment not found.", 404);
    }

    const currentState = installmentState(found.meta, found.item.startDate);
    if (opts.expectedPaidCount !== undefined && currentState.paidCount !== opts.expectedPaidCount) {
      throw new FinanceServiceError(
        "Installment state changed; please refresh and confirm again.",
        409,
      );
    }

    let payment: ReturnType<typeof payInstallment>;
    try {
      payment = payInstallment(found.meta, found.item.startDate);
    } catch (err) {
      if (err instanceof Error && err.message === "Installment already fully paid.") {
        throw new FinanceServiceError(err.message, 409);
      }
      throw err;
    }

    const shouldLog = opts.logTransaction !== false;
    const expenseAmount = toFinanceNumber(payment.metadata.amount);
    const expenseCurrency = resolveFinanceCurrency(payment.metadata, resolvedDefaultCurrency);

    if (shouldLog) {
      if (
        !Number.isFinite(expenseAmount) ||
        expenseAmount <= 0 ||
        expenseAmount > MAX_FINANCE_DECIMAL_AMOUNT
      ) {
        throw new FinanceServiceError(
          "Installment payment amount exceeds supported ledger range.",
          400,
        );
      }
      if (!hasLedgerDecimalPrecision(expenseAmount)) {
        throw new FinanceServiceError(
          "Installment payment amount must have at most 2 decimal places to log a transaction.",
          400,
        );
      }
      if (!expenseCurrency.trim()) {
        throw new FinanceServiceError(
          "Installment currency is required to log a transaction.",
          400,
        );
      }
    }

    const rawMetadata =
      typeof found.item.metadata === "string"
        ? found.item.metadata
        : found.item.metadata == null
          ? null
          : JSON.stringify(found.item.metadata);
    const expectedDueDate =
      found.item.dueDate instanceof Date
        ? found.item.dueDate
        : found.item.dueDate
          ? new Date(found.item.dueDate)
          : null;

    const updated = await tx.item.updateMany({
      where: {
        id: found.item.id,
        type: "finance",
        status: found.item.status,
        metadata: rawMetadata,
        dueDate: expectedDueDate,
      },
      data: {
        metadata: JSON.stringify(payment.metadata),
        dueDate: payment.dueDate,
        status: payment.status,
      },
    });
    if (updated.count !== 1) {
      throw new FinanceServiceError(
        "Installment state changed; please refresh and confirm again.",
        409,
      );
    }

    let transactionId: string | null = null;
    if (shouldLog) {
      const txRow = await tx.financeTransaction.create({
        data: {
          kind: "expense",
          amount: expenseAmount,
          currency: expenseCurrency,
          category: "Trả góp",
          note: found.item.title,
          occurredAt,
        },
      });
      transactionId = txRow.id;
    }

    const saved = await tx.item.findUnique({
      where: { id: found.item.id },
      select: FINANCE_ITEM_SELECT,
    });
    if (!saved) {
      throw new FinanceServiceError("Installment not found.", 404);
    }
    const savedMeta = parseItemMetadata(saved.metadata);
    if (!savedMeta) {
      throw new FinanceServiceError("Saved installment metadata is invalid.", 500);
    }

    return {
      installment: serializeInstallmentItem(saved, savedMeta, resolvedDefaultCurrency),
      transactionId,
    };
  });
}

export interface InstallmentWriteInput {
  type: string;
  status?: string;
  startDate?: Date | null;
  dueDate?: Date | null;
  recurrenceRule?: string | null;
  metadata?: ItemMetadata | string | null;
}

export interface ExistingItemSnapshot {
  type: string;
  status: string;
  startDate: Date | null;
  dueDate: Date | null;
  recurrenceRule: string | null;
  metadata: string | null;
}

export type NormalizeInstallmentWriteResult =
  | {
      ok: true;
      isInstallment: false;
      metadata?: string | null;
    }
  | {
      ok: true;
      isInstallment: true;
      metadata: string;
      status: "active" | "done" | "archived";
      dueDate: Date | null;
      recurrenceRule: null;
    }
  | {
      ok: false;
      error: string;
    };

function validateInstallmentWriteInputs(params: {
  total: unknown;
  months: unknown;
  amount: unknown;
  paidCount: unknown;
  provider: unknown;
}):
  | {
      ok: true;
      total: number;
      months: number;
      amount: number | undefined;
      paidCount: number;
      provider: string | null | undefined;
    }
  | { ok: false; error: string } {
  const { total, months, amount, paidCount, provider } = params;
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) {
    return { ok: false, error: "Installment 'total' must be a positive number." };
  }
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 360) {
    return { ok: false, error: "Installment 'months' must be an integer between 1 and 360." };
  }
  if (
    amount !== undefined &&
    (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)
  ) {
    return { ok: false, error: "Installment 'amount' must be a non-negative number." };
  }
  if (amount !== undefined && amount > 0 && !hasLedgerDecimalPrecision(amount)) {
    return { ok: false, error: INSTALLMENT_AMOUNT_PRECISION_ERROR };
  }
  if (typeof paidCount !== "number" || !Number.isFinite(paidCount)) {
    return { ok: false, error: "Installment 'paidCount' must be a number." };
  }
  if (provider !== undefined && provider !== null && typeof provider !== "string") {
    return { ok: false, error: "Installment 'provider' must be a string or null." };
  }
  return {
    ok: true,
    total,
    months,
    amount: amount !== undefined && amount > 0 ? amount : undefined,
    paidCount,
    provider,
  };
}

function mergeDefinedMetadata(base: ItemMetadata, patch: ItemMetadata): ItemMetadata {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged as ItemMetadata;
}

/**
 * Enforce installment invariants on generic Item create and edit routes (object or JSON-string
 * metadata, including partial patches). Non-installment Items pass through unchanged.
 */
export function normalizeInstallmentItemWrite(
  input: InstallmentWriteInput,
  existing?: ExistingItemSnapshot | null,
): NormalizeInstallmentWriteResult {
  const hasIncomingMeta = input.metadata !== undefined;
  let incomingMeta: ItemMetadata | null = null;
  let serializedRawMetadata: string | null | undefined;

  if (input.metadata === null) {
    serializedRawMetadata = null;
  } else if (typeof input.metadata === "string") {
    serializedRawMetadata = input.metadata;
    if (input.metadata.trim() !== "") {
      const parsed = parseJsonObject<ItemMetadata>(input.metadata);
      if (!parsed) {
        if (input.type === "finance") {
          return { ok: false, error: "Invalid JSON in metadata" };
        }
      } else {
        incomingMeta = parsed;
      }
    }
  } else if (input.metadata !== undefined) {
    incomingMeta = input.metadata;
    serializedRawMetadata = JSON.stringify(input.metadata);
  }

  if (input.type !== "finance") {
    return {
      ok: true,
      isInstallment: false,
      ...(hasIncomingMeta ? { metadata: serializedRawMetadata } : {}),
    };
  }

  const existingMeta = existing?.type === "finance" ? parseItemMetadata(existing.metadata) : null;
  const fallbackInstallmentMeta = isInstallmentMeta(existingMeta) ? existingMeta : null;

  let validatedIncoming: ItemMetadata | null = incomingMeta;
  if (
    hasIncomingMeta &&
    incomingMeta &&
    typeof input.metadata === "string" &&
    (fallbackInstallmentMeta || isInstallmentMeta(incomingMeta))
  ) {
    const schemaCheck = itemMetadataSchema.safeParse(incomingMeta);
    if (!schemaCheck.success) {
      return {
        ok: false,
        error: schemaCheck.error.issues[0]?.message || "Invalid installment metadata",
      };
    }
    validatedIncoming = schemaCheck.data;
  }

  let effectiveMeta: ItemMetadata | null = null;
  if (!hasIncomingMeta) {
    effectiveMeta = existingMeta;
  } else if (validatedIncoming === null) {
    effectiveMeta = null;
  } else if (fallbackInstallmentMeta) {
    if (validatedIncoming.kind !== undefined && validatedIncoming.kind !== "installment") {
      effectiveMeta = validatedIncoming;
    } else {
      effectiveMeta = mergeDefinedMetadata(fallbackInstallmentMeta, validatedIncoming);
    }
  } else {
    effectiveMeta = validatedIncoming;
  }

  if (!effectiveMeta || !isInstallmentMeta(effectiveMeta)) {
    return {
      ok: true,
      isInstallment: false,
      ...(hasIncomingMeta ? { metadata: serializedRawMetadata } : {}),
    };
  }

  if (typeof input.recurrenceRule === "string" && input.recurrenceRule.trim().length > 0) {
    return { ok: false, error: "Installment items cannot have a recurrenceRule." };
  }

  const isArchiveOnlyPatch =
    input.status === "archived" &&
    !hasIncomingMeta &&
    input.startDate === undefined &&
    input.dueDate === undefined;

  const rawTotal = effectiveMeta.total;
  const rawMonths = effectiveMeta.months;
  const rawAmount = effectiveMeta.amount;
  const rawPaidCount = effectiveMeta.paidCount ?? 0;
  const rawCurrency = effectiveMeta.currency;
  const rawProvider = effectiveMeta.provider;

  const validated = validateInstallmentWriteInputs({
    total: rawTotal,
    months: rawMonths,
    amount: rawAmount,
    paidCount: rawPaidCount,
    provider: rawProvider,
  });

  if (!validated.ok) {
    if (isArchiveOnlyPatch) {
      const cleanedExisting: FinanceMetadata = { ...effectiveMeta };
      delete cleanedExisting.recurring;
      return {
        ok: true,
        isInstallment: true,
        metadata: JSON.stringify(cleanedExisting),
        status: "archived",
        dueDate: existing?.dueDate ?? null,
        recurrenceRule: null,
      };
    }
    return validated;
  }

  const effectiveStartDate =
    input.startDate !== undefined ? input.startDate : (existing?.startDate ?? null);
  const fields = buildInstallmentFields({
    total: validated.total,
    months: validated.months,
    amount: validated.amount,
    currency: typeof rawCurrency === "string" ? rawCurrency : undefined,
    paidCount: validated.paidCount,
    provider: validated.provider,
    startDate: effectiveStartDate,
    existing: effectiveMeta,
  });

  const preserveArchived =
    input.status === "archived" || (input.status === undefined && existing?.status === "archived");

  return {
    ok: true,
    isInstallment: true,
    metadata: JSON.stringify(fields.metadata),
    status: preserveArchived ? "archived" : fields.status,
    dueDate: fields.dueDate,
    recurrenceRule: null,
  };
}
