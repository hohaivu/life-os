"use client";

import { useState } from "react";
import { format } from "date-fns";
import {
  useCreateFinanceTransaction,
  useCreateItem,
  useUpdateItem,
  type FinanceInstallmentItem,
} from "@/lib/hooks";
import { formatCurrency } from "@/lib/currency";
import { fmtDate } from "@/lib/dates";
import {
  installmentState,
  nextPrefilledInstallmentAmount,
  parseFinanceInputNumber,
  parseInstallmentForm,
  payInstallment,
  type InstallmentFormDraft,
} from "@/lib/finance-commitments";
import { notify } from "@/lib/toast";
import type { FinanceMetadata, ItemDTO, ItemMetadata } from "@/types/life-os";
import { Icon } from "./icon";
import { SectionCard } from "./layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type InstallmentActionMode = { id: string; type: "pay" } | { id: string; type: "edit" } | null;

const todayInput = () => format(new Date(), "yyyy-MM-dd");

function emptyInstallmentDraft(): InstallmentFormDraft {
  return {
    title: "",
    provider: "",
    total: "",
    months: "",
    amount: "",
    startDate: todayInput(),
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
    startDate: inst.startDate ? fmtDate(inst.startDate, "yyyy-MM-dd") : todayInput(),
    paidCount: String(inst.paidCount || 0),
  };
}

interface InstallmentFormFieldsProps {
  draft: InstallmentFormDraft;
  displayCurrency: "VND" | "USD";
  amountStep: string;
  compact?: boolean;
  onFieldChange: (field: keyof InstallmentFormDraft, value: string) => void;
}

function InstallmentFormFields({
  draft,
  displayCurrency,
  amountStep,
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
        <Input
          type="number"
          min="1"
          step={amountStep}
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
        <Input
          type="number"
          min="1"
          step={amountStep}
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
  onOpenDetail: (id: string) => void;
}

export function FinanceInstallmentsCard({
  installments,
  financeItems,
  domainId,
  displayCurrency,
  defaultOccurredAt,
  onOpenDetail,
}: FinanceInstallmentsCardProps) {
  const createItem = useCreateItem();
  const updateItem = useUpdateItem();
  const createTx = useCreateFinanceTransaction();

  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<InstallmentFormDraft>(emptyInstallmentDraft);
  const [amountTouched, setAmountTouched] = useState(false);
  const [actionMode, setActionMode] = useState<InstallmentActionMode>(null);
  const [recordExpense, setRecordExpense] = useState(true);
  const [editDraft, setEditDraft] = useState<InstallmentFormDraft>(emptyInstallmentDraft);

  const totalMonthlyInstallments = installments.reduce((sum, i) => sum + (i.monthlyAmount || 0), 0);
  const amountStep = displayCurrency === "VND" ? "10000" : "0.01";
  const getExistingItem = (id: string) => financeItems.find((item) => item.id === id);
  const getExistingMeta = (id: string): ItemMetadata => {
    const existingItem = getExistingItem(id);
    return existingItem?.metadata ? { ...existingItem.metadata } : {};
  };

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
    const metadata: FinanceMetadata = {
      kind: "installment",
      total,
      months,
      amount,
      currency: displayCurrency,
      paidCount,
      ...(provider ? { provider } : {}),
    };
    const state = installmentState(metadata, startDate);

    try {
      await createItem.mutateAsync({
        type: "finance",
        title,
        status: state.finished ? "done" : "active",
        ...(domainId ? { domainId } : {}),
        startDate,
        dueDate: state.nextDueDate ? state.nextDueDate.toISOString() : null,
        metadata,
      });
      resetCreateForm();
      setCreateOpen(false);
      notify.success("Đã thêm khoản trả góp", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể thêm khoản trả góp");
    }
  }

  async function handlePayInstallment(inst: FinanceInstallmentItem) {
    const existingItem = getExistingItem(inst.id);
    const existingMeta = getExistingMeta(inst.id);
    const itemCurrency = (inst.currency || displayCurrency) as "VND" | "USD";
    const baseMeta: FinanceMetadata = {
      ...existingMeta,
      kind: "installment",
      total: inst.total,
      months: inst.months,
      amount: inst.monthlyAmount,
      paidCount: inst.paidCount,
      currency: itemCurrency,
    };
    if (inst.provider) baseMeta.provider = inst.provider;
    else delete baseMeta.provider;

    try {
      const payment = payInstallment(baseMeta, existingItem?.startDate ?? inst.startDate);
      await updateItem.mutateAsync({
        id: inst.id,
        metadata: payment.metadata,
        dueDate: payment.dueDate ? payment.dueDate.toISOString() : null,
        status: payment.status,
      });
      if (recordExpense) {
        await createTx.mutateAsync({
          kind: "expense",
          amount: inst.monthlyAmount,
          currency: itemCurrency,
          category: "Trả góp",
          note: inst.title,
          occurredAt: defaultOccurredAt,
        });
      }
      setActionMode(null);
      notify.success("Đã ghi nhận kỳ trả góp", inst.title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể cập nhật kỳ trả góp");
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
    const nextMeta: FinanceMetadata = {
      ...getExistingMeta(inst.id),
      kind: "installment",
      total,
      months,
      amount,
      currency: itemCurrency,
      paidCount,
      provider: provider || null,
    };
    delete nextMeta.recurring;
    const nextState = installmentState(nextMeta, startDate);

    try {
      await updateItem.mutateAsync({
        id: inst.id,
        title,
        startDate,
        dueDate: nextState.nextDueDate ? nextState.nextDueDate.toISOString() : null,
        status: nextState.finished ? "done" : "active",
        metadata: nextMeta,
      });
      setActionMode(null);
      notify.success("Đã cập nhật khoản trả góp", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể cập nhật khoản trả góp");
    }
  }

  async function handleArchiveInstallment(inst: FinanceInstallmentItem) {
    try {
      await updateItem.mutateAsync({ id: inst.id, status: "archived" });
      if (actionMode?.id === inst.id) setActionMode(null);
      notify.success("Đã lưu trữ khoản trả góp", inst.title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể lưu trữ khoản trả góp");
    }
  }

  return (
    <SectionCard
      title="Trả góp"
      icon="CreditCard"
      action={
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
            {formatCurrency(totalMonthlyInstallments, displayCurrency)}/tháng
          </span>
          <Button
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
            amountStep={amountStep}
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

      {installments.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Chưa có khoản trả góp nào. Nhấn &ldquo;+ Thêm&rdquo; để bắt đầu theo dõi.
        </p>
      ) : (
        <div className="space-y-3">
          {installments.map((inst) => {
            const pct =
              inst.months > 0 ? Math.min(100, Math.round((inst.paidCount / inst.months) * 100)) : 0;
            const itemCurrency = inst.currency || displayCurrency;
            const nextDueLabel = inst.dueDate ? fmtDate(inst.dueDate, "dd/MM") : "";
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

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Delete installment ${inst.title}`}
                          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-rose-500"
                        >
                          <Icon name="Trash2" className="h-3 w-3" />
                          Xóa
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Lưu trữ khoản trả góp?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Khoản trả góp &ldquo;{inst.title}&rdquo; sẽ được ẩn khỏi danh sách đang
                            theo dõi (lịch sử giao dịch vẫn được giữ nguyên).
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Hủy</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleArchiveInstallment(inst)}>
                            Xác nhận xóa
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                )}

                {isPaying && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-2.5">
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
                          size="sm"
                          variant="ghost"
                          onClick={() => setActionMode(null)}
                          className="h-7 px-2 text-xs"
                        >
                          Hủy
                        </Button>
                        <Button
                          size="sm"
                          disabled={updateItem.isPending || createTx.isPending}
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
                      amountStep={amountStep}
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
