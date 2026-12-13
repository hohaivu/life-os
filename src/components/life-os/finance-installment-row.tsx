"use client";

import type { FinanceInstallmentItem } from "@/lib/hooks";
import { formatCurrency } from "@/lib/currency";
import { fmtUtcDayMonth, todayDateInput, toUtcDateInput } from "@/lib/dates";
import { roundCurrency, type InstallmentFormDraft } from "@/lib/finance-commitments";
import { Icon } from "./icon";
import { FinanceAmountInput, FinanceArchiveDialog } from "./finance-commitment-shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

export function formatInstallmentObligationLine(
  inst: Pick<
    FinanceInstallmentItem,
    "months" | "monthlyAmount" | "obligationTotal" | "fee" | "total"
  >,
  currency: string,
): string {
  const obligationTotal =
    inst.obligationTotal > 0
      ? inst.obligationTotal
      : roundCurrency(inst.total + Math.max(0, inst.fee));
  const base = `${inst.months} kỳ × ${formatCurrency(inst.monthlyAmount, currency)} = ${formatCurrency(obligationTotal, currency)}`;
  return inst.fee > 0 ? `${base} (gồm phí ${formatCurrency(inst.fee, currency)})` : base;
}

export function emptyInstallmentDraft(): InstallmentFormDraft {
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

export function draftFromInstallment(inst: FinanceInstallmentItem): InstallmentFormDraft {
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

export interface InstallmentFormFieldsProps {
  draft: InstallmentFormDraft;
  displayCurrency: "VND" | "USD";
  compact?: boolean;
  onFieldChange: (field: keyof InstallmentFormDraft, value: string) => void;
}

export function InstallmentFormFields({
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

export interface FinanceInstallmentRowProps {
  inst: FinanceInstallmentItem;
  displayCurrency: "VND" | "USD";
  dueBeforePayday?: number;
  isPaying: boolean;
  isEditing: boolean;
  recordExpense: boolean;
  editDraft: InstallmentFormDraft;
  isPayPending: boolean;
  isUpdatePending: boolean;
  payTriggerRef: (el: HTMLButtonElement | null) => void;
  payCancelRef: React.RefObject<HTMLButtonElement | null>;
  onOpenDetail: (id: string) => void;
  onStartPay: () => void;
  onCancelPay: () => void;
  onConfirmPay: () => void;
  onRecordExpenseChange: (checked: boolean) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onEditFieldChange: (field: keyof InstallmentFormDraft, value: string) => void;
  onSaveEdit: () => void;
  onArchive: () => void;
}

export function FinanceInstallmentRow({
  inst,
  displayCurrency,
  dueBeforePayday = 0,
  isPaying,
  isEditing,
  recordExpense,
  editDraft,
  isPayPending,
  isUpdatePending,
  payTriggerRef,
  payCancelRef,
  onOpenDetail,
  onStartPay,
  onCancelPay,
  onConfirmPay,
  onRecordExpenseChange,
  onStartEdit,
  onCancelEdit,
  onEditFieldChange,
  onSaveEdit,
  onArchive,
}: FinanceInstallmentRowProps) {
  const pct = inst.months > 0 ? Math.min(100, Math.round((inst.paidCount / inst.months) * 100)) : 0;
  const itemCurrency = inst.currency || displayCurrency;
  const nextDueLabel = fmtUtcDayMonth(inst.dueDate);

  return (
    <div className="rounded-xl border border-border/50 bg-background/50 p-3">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0 flex-1 truncate">
          <button
            type="button"
            onClick={() => onOpenDetail(inst.id)}
            className="font-semibold hover:text-blue-600"
          >
            {inst.title}
          </button>
          {inst.provider && (
            <span className="ml-1.5 text-[11px] text-muted-foreground">· {inst.provider}</span>
          )}
        </div>
        <span className="shrink-0 font-semibold tabular-nums">
          {formatCurrency(inst.monthlyAmount, itemCurrency)}/tháng
        </span>
      </div>

      <p className="text-[11px] tabular-nums text-foreground">
        {formatInstallmentObligationLine(inst, itemCurrency)}
      </p>
      {dueBeforePayday > 0 && (
        <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
          Đã giữ {formatCurrency(dueBeforePayday, itemCurrency)} cho kỳ này
        </p>
      )}

      <Progress value={pct} className="mt-2 h-2" />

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
              ref={payTriggerRef}
              type="button"
              onClick={onStartPay}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 hover:underline dark:text-emerald-400"
            >
              <Icon name="CheckCircle2" className="h-3 w-3" />
              Đã trả kỳ này
            </button>
            <button
              type="button"
              onClick={onStartEdit}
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
            onConfirm={onArchive}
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
              onCancelPay();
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
                onClick={onCancelPay}
                className="h-7 px-2 text-xs"
              >
                Hủy
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isPayPending}
                onClick={onConfirmPay}
                className="h-7 px-2.5 text-xs"
              >
                Xác nhận
              </Button>
            </div>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Checkbox
              checked={recordExpense}
              onCheckedChange={(checked) => onRecordExpenseChange(checked === true)}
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
            onFieldChange={onEditFieldChange}
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={onCancelEdit} className="h-7 px-2 text-xs">
              Hủy
            </Button>
            <Button
              size="sm"
              disabled={isUpdatePending}
              onClick={onSaveEdit}
              className="h-7 px-2.5 text-xs"
            >
              Lưu
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
