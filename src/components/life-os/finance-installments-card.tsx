"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useCreateItem,
  usePayInstallment,
  useSafeToSpend,
  useUpdateItem,
  type FinanceInstallmentItem,
} from "@/lib/hooks";
import { getErrorMessage } from "@/lib/api";
import {
  buildInstallmentFields,
  nextPrefilledInstallmentAmount,
  parseFinanceInputNumber,
  parseInstallmentForm,
  type InstallmentFormDraft,
} from "@/lib/finance-commitments";
import { notify } from "@/lib/toast";
import type { ItemDTO } from "@/types/life-os";
import { Icon } from "./icon";
import { SectionCard } from "./layout";
import {
  FinanceCommitmentHeaderTotal,
  FinanceCommitmentListState,
  type FinanceQueryState,
} from "./finance-commitment-shared";
import {
  draftFromInstallment,
  emptyInstallmentDraft,
  FinanceInstallmentRow,
  InstallmentFormFields,
} from "./finance-installment-row";
import { Button } from "@/components/ui/button";

type InstallmentActionMode = { id: string; type: "pay" } | { id: string; type: "edit" } | null;

interface FinanceInstallmentsCardProps {
  installments: FinanceInstallmentItem[];
  financeItems: ItemDTO[];
  domainId?: string;
  displayCurrency: "VND" | "USD";
  defaultOccurredAt: string;
  status?: FinanceQueryState;
  onRetry?: () => void;
  onOpenDetail: (id: string) => void;
}

export function FinanceInstallmentsCard({
  installments,
  financeItems,
  domainId,
  displayCurrency,
  defaultOccurredAt,
  status = "ready",
  onRetry,
  onOpenDetail,
}: FinanceInstallmentsCardProps) {
  const createItem = useCreateItem();
  const updateItem = useUpdateItem();
  const payInstallmentMutation = usePayInstallment();
  const { data: safeToSpend } = useSafeToSpend();

  const dueBeforePaydayById = useMemo(
    () =>
      new Map(
        safeToSpend && safeToSpend.status !== "needs_setup"
          ? safeToSpend.commitments.installments.map((item) => [item.id, item.dueBeforePayday])
          : [],
      ),
    [safeToSpend],
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<InstallmentFormDraft>(emptyInstallmentDraft);
  const [amountTouched, setAmountTouched] = useState(false);
  const [actionMode, setActionMode] = useState<InstallmentActionMode>(null);
  const [recordExpense, setRecordExpense] = useState(true);
  const [editDraft, setEditDraft] = useState<InstallmentFormDraft>(emptyInstallmentDraft);

  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const payTriggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const payCancelRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<
    { kind: "pay-trigger"; id: string } | { kind: "add-button" } | null
  >(null);

  useEffect(() => {
    if (actionMode?.type === "pay") {
      payCancelRef.current?.focus();
      return;
    }
    if (actionMode !== null) return;
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    if (pending.kind === "pay-trigger") {
      const target = payTriggerRefs.current.get(pending.id) ?? addButtonRef.current;
      target?.focus();
    } else {
      addButtonRef.current?.focus();
    }
  }, [actionMode]);

  useEffect(() => {
    if (actionMode && !installments.some((item) => item.id === actionMode.id)) {
      pendingFocusRef.current = { kind: "add-button" };
      setActionMode(null);
    }
  }, [actionMode, installments]);

  const totalMonthlyInstallments = installments.reduce((sum, i) => sum + (i.monthlyAmount || 0), 0);
  const getExistingItem = (id: string) => financeItems.find((item) => item.id === id);

  function resetCreateForm() {
    setCreateDraft(emptyInstallmentDraft());
    setAmountTouched(false);
  }

  function handleCreateFieldChange(field: keyof InstallmentFormDraft, value: string) {
    if (field === "amount") setAmountTouched(true);
    setCreateDraft((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "total" || field === "months") {
        next.amount = nextPrefilledInstallmentAmount({
          total: parseFinanceInputNumber(next.total),
          months: parseFinanceInputNumber(next.months),
          currency: displayCurrency,
          currentAmountInput: prev.amount,
          userEditedAmount: amountTouched,
        });
      }
      return next;
    });
  }

  async function handleCreateInstallment(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseInstallmentForm(createDraft, displayCurrency, true);
    if (!parsed.ok) {
      notify.error(parsed.error);
      return;
    }
    const { title, provider, total, months, amount, paidCount, startDate } = parsed.value;
    const { metadata, dueDate, status } = buildInstallmentFields({
      total,
      months,
      amount,
      currency: displayCurrency,
      paidCount,
      provider,
      startDate,
    });

    try {
      await createItem.mutateAsync({
        type: "finance",
        title,
        status,
        ...(domainId ? { domainId } : {}),
        startDate,
        dueDate: dueDate ? dueDate.toISOString() : null,
        metadata,
      });
      resetCreateForm();
      setCreateOpen(false);
      notify.success("Đã thêm khoản trả góp", title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể thêm khoản trả góp"));
    }
  }

  function cancelPay(id: string) {
    pendingFocusRef.current = { kind: "pay-trigger", id };
    setActionMode(null);
  }

  async function handlePayInstallment(inst: FinanceInstallmentItem) {
    try {
      const result = await payInstallmentMutation.mutateAsync({
        id: inst.id,
        logTransaction: recordExpense,
        occurredAt: defaultOccurredAt,
        expectedPaidCount: inst.paidCount,
      });
      const fallbackRow =
        result.installment.remainingCount === 0
          ? installments.find((other) => other.id !== inst.id)
          : inst;
      pendingFocusRef.current = fallbackRow
        ? { kind: "pay-trigger", id: fallbackRow.id }
        : { kind: "add-button" };
      setActionMode(null);
      notify.success("Đã ghi nhận kỳ trả góp", inst.title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể cập nhật kỳ trả góp"));
    }
  }

  async function handleSaveEdit(inst: FinanceInstallmentItem) {
    const itemCurrency = (inst.currency || displayCurrency) as "VND" | "USD";
    const parsed = parseInstallmentForm(editDraft, itemCurrency, false);
    if (!parsed.ok) {
      notify.error(parsed.error);
      return;
    }
    const { title, provider, total, months, amount, paidCount, startDate } = parsed.value;
    const { metadata, dueDate, status } = buildInstallmentFields({
      total,
      months,
      amount,
      currency: itemCurrency,
      paidCount,
      provider,
      startDate,
      existing: getExistingItem(inst.id)?.metadata,
    });

    try {
      await updateItem.mutateAsync({
        id: inst.id,
        title,
        startDate,
        dueDate: dueDate ? dueDate.toISOString() : null,
        status,
        metadata: { ...metadata, provider: provider || null },
      });
      setActionMode(null);
      notify.success("Đã cập nhật khoản trả góp", title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể cập nhật khoản trả góp"));
    }
  }

  async function handleArchiveInstallment(inst: FinanceInstallmentItem) {
    try {
      await updateItem.mutateAsync({ id: inst.id, status: "archived" });
      if (actionMode?.id === inst.id) {
        pendingFocusRef.current = { kind: "add-button" };
        setActionMode(null);
      }
      notify.success("Đã lưu trữ khoản trả góp", inst.title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể lưu trữ khoản trả góp"));
    }
  }

  return (
    <SectionCard
      title="Trả góp"
      icon="CreditCard"
      action={
        <div className="flex items-center gap-2">
          <FinanceCommitmentHeaderTotal
            state={status}
            amount={totalMonthlyInstallments}
            currency={displayCurrency}
          />
          <Button
            ref={addButtonRef}
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => {
              setCreateOpen((open) => {
                if (!open) resetCreateForm();
                return !open;
              });
            }}
          >
            <Icon name="Plus" className="h-3 w-3" />
            Thêm
          </Button>
        </div>
      }
    >
      {createOpen && (
        <form
          onSubmit={handleCreateInstallment}
          className="mb-3 space-y-2 rounded-xl border border-border/60 bg-muted/30 p-3"
        >
          <InstallmentFormFields
            draft={createDraft}
            displayCurrency={displayCurrency}
            onFieldChange={handleCreateFieldChange}
          />
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                resetCreateForm();
                setCreateOpen(false);
              }}
              className="h-7 px-2.5 text-xs"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={createItem.isPending}
              className="h-7 px-3 text-xs"
            >
              Lưu
            </Button>
          </div>
        </form>
      )}

      {status !== "ready" || installments.length === 0 ? (
        <FinanceCommitmentListState
          state={status}
          loadingLabel="Đang tải khoản trả góp..."
          errorLabel="Không thể tải danh sách trả góp."
          emptyLabel='Chưa có khoản trả góp nào. Nhấn "+ Thêm" để bắt đầu theo dõi.'
          onRetry={onRetry}
        />
      ) : (
        <div className="space-y-3">
          {installments.map((inst) => (
            <FinanceInstallmentRow
              key={inst.id}
              inst={inst}
              displayCurrency={displayCurrency}
              dueBeforePayday={dueBeforePaydayById.get(inst.id) ?? 0}
              isPaying={actionMode?.id === inst.id && actionMode.type === "pay"}
              isEditing={actionMode?.id === inst.id && actionMode.type === "edit"}
              recordExpense={recordExpense}
              editDraft={editDraft}
              isPayPending={payInstallmentMutation.isPending}
              isUpdatePending={updateItem.isPending}
              payTriggerRef={(el) => {
                if (el) {
                  payTriggerRefs.current.set(inst.id, el);
                } else {
                  payTriggerRefs.current.delete(inst.id);
                }
              }}
              payCancelRef={payCancelRef}
              onOpenDetail={onOpenDetail}
              onStartPay={() => {
                setActionMode({ id: inst.id, type: "pay" });
                setRecordExpense(true);
              }}
              onCancelPay={() => cancelPay(inst.id)}
              onConfirmPay={() => void handlePayInstallment(inst)}
              onRecordExpenseChange={setRecordExpense}
              onStartEdit={() => {
                setActionMode({ id: inst.id, type: "edit" });
                setEditDraft(draftFromInstallment(inst));
              }}
              onCancelEdit={() => setActionMode(null)}
              onEditFieldChange={(field, value) =>
                setEditDraft((prev) => ({ ...prev, [field]: value }))
              }
              onSaveEdit={() => void handleSaveEdit(inst)}
              onArchive={() => void handleArchiveInstallment(inst)}
            />
          ))}
        </div>
      )}
    </SectionCard>
  );
}
