"use client";

import { useState } from "react";
import { useDeleteFinanceTransaction, useUpdateFinanceTransaction } from "@/lib/hooks";
import { Icon } from "./icon";
import { parseFinanceInputNumber } from "@/lib/finance-commitments";
import { SectionCard } from "./layout";
import { FinanceCommitmentListState, type FinanceQueryState } from "./finance-commitment-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency, parseVietnameseAmount } from "@/lib/currency";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { FinanceTransactionDTO } from "@/types/life-os";
import type { FinanceTransactionKind } from "@/lib/validators";

/** VND accepts "45k" / "1tr2" when the parse is sure; otherwise the plain number parse ("45" = 45). */
export function parseTxAmountInput(raw: string, currency: string): number {
  if (currency === "VND") {
    const parsed = parseVietnameseAmount(raw);
    if (parsed.confidence === "sure") return parsed.amount;
  }
  return parseFinanceInputNumber(raw);
}

type EditDraft = { amount: string; category: string; note: string; kind: FinanceTransactionKind };

export function FinanceTransactionsCard({
  transactions,
  status,
  monthLabel,
  displayCurrency,
  onRetry,
}: {
  transactions: FinanceTransactionDTO[];
  status: FinanceQueryState;
  monthLabel: string;
  displayCurrency: string;
  onRetry: () => void;
}) {
  const deleteTx = useDeleteFinanceTransaction();
  const updateTx = useUpdateFinanceTransaction();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);

  async function handleDeleteTx(id: string) {
    try {
      await deleteTx.mutateAsync(id);
      notify.success("Đã xóa giao dịch");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể xóa giao dịch"));
    }
  }

  function startEdit(tx: FinanceTransactionDTO) {
    setEditingId(tx.id);
    setDraft({
      amount: String(tx.amount),
      category: tx.category,
      note: tx.note ?? "",
      kind: tx.kind as FinanceTransactionKind,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
  }

  async function saveEdit(tx: FinanceTransactionDTO, e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const amount = parseTxAmountInput(draft.amount, tx.currency || displayCurrency);
    if (!Number.isFinite(amount) || amount <= 0) {
      notify.error("Nhập số tiền hợp lệ");
      return;
    }
    const category = draft.category.trim() || "Khác";
    const note = draft.note.trim();
    // Send only edited fields so PATCH never rewrites untouched ones.
    const changes = {
      ...(amount !== tx.amount ? { amount } : {}),
      ...(category !== tx.category ? { category } : {}),
      ...(note !== (tx.note ?? "") ? { note } : {}),
      ...(draft.kind !== tx.kind ? { kind: draft.kind } : {}),
    };
    if (Object.keys(changes).length === 0) {
      cancelEdit();
      return;
    }
    try {
      await updateTx.mutateAsync({ id: tx.id, ...changes });
      cancelEdit();
      notify.success("Đã cập nhật giao dịch");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể cập nhật giao dịch"));
    }
  }

  return (
    <SectionCard
      title={
        status === "ready"
          ? `Giao dịch tháng ${monthLabel} (${transactions.length})`
          : `Giao dịch tháng ${monthLabel}`
      }
      icon="Receipt"
    >
      {status !== "ready" || transactions.length === 0 ? (
        <FinanceCommitmentListState
          state={status}
          loadingLabel="Đang tải giao dịch..."
          errorLabel="Không thể tải danh sách giao dịch."
          emptyLabel={`Chưa có giao dịch nào trong tháng ${monthLabel}.`}
          onRetry={onRetry}
        />
      ) : (
        <div className="space-y-1.5">
          {transactions.map((tx) => {
            if (editingId === tx.id && draft) {
              return (
                <form
                  key={tx.id}
                  onSubmit={(e) => void saveEdit(tx, e)}
                  className="grid gap-2 rounded-xl border border-border/50 bg-background/50 px-3 py-2 text-xs sm:grid-cols-12"
                >
                  <div className="sm:col-span-2">
                    <Select
                      value={draft.kind}
                      onValueChange={(v) =>
                        setDraft({ ...draft, kind: v as FinanceTransactionKind })
                      }
                    >
                      <SelectTrigger className="h-8 text-xs" aria-label="Loại giao dịch">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="expense">Chi tiêu</SelectItem>
                        <SelectItem value="income">Thu nhập</SelectItem>
                        <SelectItem value="saving">Tiết kiệm</SelectItem>
                        <SelectItem value="transfer">Chuyển khoản</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={draft.amount}
                    onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                    aria-label="Số tiền"
                    className="h-8 text-xs sm:col-span-2"
                  />
                  <Input
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                    list="finance-category-list"
                    aria-label="Danh mục"
                    className="h-8 text-xs sm:col-span-3"
                  />
                  <Input
                    value={draft.note}
                    onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                    aria-label="Ghi chú"
                    className="h-8 text-xs sm:col-span-3"
                  />
                  <div className="flex gap-1 sm:col-span-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={updateTx.isPending}
                      className="h-8 flex-1 text-xs"
                    >
                      Lưu
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={cancelEdit}
                      className="h-8 flex-1 text-xs"
                    >
                      Hủy
                    </Button>
                  </div>
                </form>
              );
            }
            const isIncome = tx.kind === "income";
            const isSaving = tx.kind === "saving";
            return (
              <div
                key={tx.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-background/50 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{tx.category}</span>
                    {tx.note && <span className="truncate text-muted-foreground">· {tx.note}</span>}
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    {fmtDate(tx.occurredAt, "dd/MM/yyyy")} · {tx.kind}
                    {tx.recurringRule && tx.recurringRule !== "one-time"
                      ? ` · ${tx.recurringRule}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      isIncome
                        ? "text-emerald-600 dark:text-emerald-400"
                        : isSaving
                          ? "text-blue-600 dark:text-blue-400"
                          : "text-foreground",
                    )}
                  >
                    {isIncome ? "+" : "−"}
                    {formatCurrency(tx.amount, tx.currency || displayCurrency)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => startEdit(tx)}
                    aria-label="Edit transaction"
                    className="h-6 w-6 text-muted-foreground"
                  >
                    <Icon name="Pencil" className="h-3.5 w-3.5" />
                  </Button>
                  <button
                    type="button"
                    disabled={deleteTx.isPending}
                    onClick={() => handleDeleteTx(tx.id)}
                    aria-label="Delete transaction"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Icon name="Trash2" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
