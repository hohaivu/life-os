"use client";

import { useEffect, useRef, useState } from "react";
import {
  useCreateItem,
  usePayInstallment,
  useUpdateItem,
  type FinanceInstallmentItem,
} from "@/lib/hooks";
import { getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/currency";
import { fmtUtcDayMonth, todayDateInput, toUtcDateInput } from "@/lib/dates";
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
  FinanceAmountInput,
  FinanceArchiveDialog,
  FinanceCommitmentHeaderTotal,
  FinanceCommitmentListState,
  type FinanceQueryState,
} from "./finance-commitment-shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

type InstallmentActionMode = { id: string; type: "pay" } | { id: string; type: "edit" } | null;

function emptyInstallmentDraft(): InstallmentFormDraft {
  return {
    title: "",
    provider: "",
    total: "",
    months: "",
    amount: "",
    startDate: todayDateInput(),
    paidCount: "0",
  };
}

function draftFromInstallment(inst: FinanceInstallmentItem): InstallmentFormDraft {
  return {
    title: inst.title,
    provider: inst.provider || "",
    total: String(inst.total || 0),
    months: String(inst.months || 1),
    amount: String(inst.monthlyAmount || 0),
    startDate: toUtcDateInput(inst.startDate) || todayDateInput(),
    paidCount: String(inst.paidCount || 0),
  };
}

interface InstallmentFormFieldsProps {
  draft: InstallmentFormDraft;
  displayCurrency: "VND" | "USD";
  compact?: boolean;
  onFieldChange: (field: keyof InstallmentFormDraft, value: string) => void;
}

function InstallmentFormFields({
  draft,
  displayCurrency,
  compact = false,
  onFieldChange,
}: InstallmentFormFieldsProps) {
  const h = compact ? "h-7 text-xs" : "h-8 text-xs";
  const labelSpace = compact ? "space-y-0.5" : "space-y-1";

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          value={draft.title}
          onChange={(e) => onFieldChange("title", e.target.value)}
          placeholder={compact ? "Tên khoản trả góp" : "Tên khoản trả góp (vd: MacBook Pro)"}
          className={h}
        />
        <Input
          value={draft.provider}
          onChange={(e) => onFieldChange("provider", e.target.value)}
          placeholder="Nơi trả góp (tùy chọn)"
          className={h}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <FinanceAmountInput
          currency={displayCurrency}
          value={draft.total}
          onChange={(e) => onFieldChange("total", e.target.value)}
          placeholder={compact ? "Tổng tiền" : `Tổng tiền (${displayCurrency})`}
          className={h}
        />
        <Input
          type="number"
          min="1"
          step="1"
          value={draft.months}
          onChange={(e) => onFieldChange("months", e.target.value)}
          placeholder="Số tháng"
          className={h}
        />
        <FinanceAmountInput
          currency={displayCurrency}
          value={draft.amount}
          onChange={(e) => onFieldChange("amount", e.target.value)}
          placeholder="Tiền mỗi tháng"
          className={h}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className={labelSpace}>
          <span className="block text-[10px] text-muted-foreground">Ngày bắt đầu</span>
          <Input
            type="date"
            value={draft.startDate}
            onChange={(e) => onFieldChange("startDate", e.target.value)}
            aria-label="Ngày bắt đầu"
            className={h}
          />
        </div>
        <div className={labelSpace}>
          <span className="block text-[10px] text-muted-foreground">Đã trả (kỳ)</span>
          <Input
            type="number"
            min="0"
            step="1"
            value={draft.paidCount}
            onChange={(e) => onFieldChange("paidCount", e.target.value)}
            placeholder="Đã trả (kỳ)"
            aria-label="Đã trả (kỳ)"
            className={h}
          />
        </div>
      </div>
    </>
  );
}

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
          {installments.map((inst) => {
            const pct =
              inst.months > 0 ? Math.min(100, Math.round((inst.paidCount / inst.months) * 100)) : 0;
            const itemCurrency = inst.currency || displayCurrency;
            const nextDueLabel = fmtUtcDayMonth(inst.dueDate);
            const isPaying = actionMode?.id === inst.id && actionMode.type === "pay";
            const isEditing = actionMode?.id === inst.id && actionMode.type === "edit";

            return (
              <div
                key={inst.id}
                className="rounded-xl border border-border/50 bg-background/50 p-3"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1 truncate">
                    <button
                      type="button"
                      onClick={() => onOpenDetail(inst.id)}
                      className="font-semibold hover:text-blue-600"
                    >
                      {inst.title}
                    </button>
                    {inst.provider && (
                      <span className="ml-1.5 text-[11px] text-muted-foreground">
                        · {inst.provider}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatCurrency(inst.monthlyAmount, itemCurrency)}/tháng
                  </span>
                </div>

                <Progress value={pct} className="h-2" />

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="tabular-nums">
                    {inst.paidCount}/{inst.months} kỳ
                    {nextDueLabel ? ` · Kỳ tới: ${nextDueLabel}` : ""}
                  </span>
                  <span className="tabular-nums">
                    Còn lại: {formatCurrency(inst.remainingAmount, itemCurrency)}
                  </span>
                </div>

                {!isPaying && !isEditing && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        ref={(el) => {
                          if (el) {
                            payTriggerRefs.current.set(inst.id, el);
                          } else {
                            payTriggerRefs.current.delete(inst.id);
                          }
                        }}
                        type="button"
                        onClick={() => {
                          setActionMode({ id: inst.id, type: "pay" });
                          setRecordExpense(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                      >
                        <Icon name="CheckCircle2" className="h-3 w-3" />
                        Đã trả kỳ này
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionMode({ id: inst.id, type: "edit" });
                          setEditDraft(draftFromInstallment(inst));
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        <Icon name="Pencil" className="h-3 w-3" />
                        Sửa
                      </button>
                    </div>

                    <FinanceArchiveDialog
                      ariaLabel={`Lưu trữ khoản trả góp ${inst.title}`}
                      triggerLabel="Lưu trữ"
                      triggerClassName="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-rose-500"
                      title="Lưu trữ khoản trả góp?"
                      description={`Khoản trả góp "${inst.title}" sẽ được ẩn khỏi danh sách đang theo dõi (lịch sử giao dịch vẫn được giữ nguyên).`}
                      onConfirm={() => handleArchiveInstallment(inst)}
                    />
                  </div>
                )}

                {isPaying && (
                  <div
                    role="region"
                    aria-label={`Xác nhận trả kỳ ${inst.title}`}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        cancelPay(inst.id);
                      }
                    }}
                    className="mt-2.5 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>
                        Xác nhận trả kỳ{" "}
                        <strong className="tabular-nums">
                          {inst.paidCount + 1}/{inst.months}
                        </strong>{" "}
                        ({formatCurrency(inst.monthlyAmount, itemCurrency)})?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          ref={payCancelRef}
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => cancelPay(inst.id)}
                          className="h-7 px-2 text-xs"
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={payInstallmentMutation.isPending}
                          onClick={() => handlePayInstallment(inst)}
                          className="h-7 px-2.5 text-xs"
                        >
                          Xác nhận
                        </Button>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <Checkbox
                        checked={recordExpense}
                        onCheckedChange={(checked) => setRecordExpense(checked === true)}
                      />
                      <span>Ghi vào chi tiêu</span>
                    </label>
                  </div>
                )}

                {isEditing && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-2.5">
                    <InstallmentFormFields
                      draft={editDraft}
                      displayCurrency={itemCurrency as "VND" | "USD"}
                      compact
                      onFieldChange={(field, value) =>
                        setEditDraft((prev) => ({ ...prev, [field]: value }))
                      }
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActionMode(null)}
                        className="h-7 px-2 text-xs"
                      >
                        Hủy
                      </Button>
                      <Button
                        size="sm"
                        disabled={updateItem.isPending}
                        onClick={() => handleSaveEdit(inst)}
                        className="h-7 px-2.5 text-xs"
                      >
                        Lưu
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
