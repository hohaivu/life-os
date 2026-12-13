import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { serializeAccount } from "@/lib/services/finance";
import { FinanceServiceError } from "@/lib/services/finance-installments";
import { createFinanceAccountSchema, updateFinanceAccountSchema } from "@/lib/validators";

export async function listFinanceAccounts() {
  const accounts = await db.financeAccount.findMany({
    orderBy: { createdAt: "asc" },
  });
  return accounts.map(serializeAccount);
}

export async function createFinanceAccount(rawInput: unknown) {
  const parsed = createFinanceAccountSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new FinanceServiceError(
      parsed.error.issues[0]?.message || "Invalid account payload",
      400,
    );
  }

  const account = await db.financeAccount.create({
    data: parsed.data,
  });
  return serializeAccount(account);
}

export async function updateFinanceAccount(id: string, rawInput: unknown, now: Date = new Date()) {
  const existing = await db.financeAccount.findUnique({ where: { id } });
  if (!existing) {
    throw new FinanceServiceError("Finance account not found", 404);
  }

  const parsed = updateFinanceAccountSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new FinanceServiceError(
      parsed.error.issues[0]?.message || "Invalid account update payload",
      400,
    );
  }

  const data: Prisma.FinanceAccountUpdateInput = { ...parsed.data };
  if (parsed.data.balance !== undefined) {
    data.balanceAsOf = now;
  }

  const updated = await db.financeAccount.update({
    where: { id },
    data,
  });
  return serializeAccount(updated);
}

export async function deleteFinanceAccount(id: string) {
  const existing = await db.financeAccount.findUnique({ where: { id } });
  if (!existing) {
    throw new FinanceServiceError("Finance account not found", 404);
  }

  await db.financeAccount.delete({ where: { id } });
  return serializeAccount(existing);
}
