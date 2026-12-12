"use client";

import { useState } from "react";
import { format } from "date-fns";
import { useCreateItem, useUpdateItem, type FinanceSubscriptionItem } from "@/lib/hooks";
import { getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/currency";
import { fmtDate } from "@/lib/dates";
import { parseDateInputToIso, parseFinanceInputNumber } from "@/lib/finance-commitments";
import { notify } from "@/lib/toast";
import type { ItemDTO, ItemMetadata } from "@/types/life-os";
import { Icon } from "./icon";
import { SectionCard } from "./layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

type RecurringRule = "daily" | "weekly" | "monthly" | "yearly";

const CYCLE_LABELS: Record<RecurringRule, string> = {
  daily: "Hàng ngày",
  weekly: "Hàng tuần",
  monthly: "Hàng tháng",
  yearly: "Hàng năm",
};

interface SubscriptionFormDraft {
  title: string;
  category: string;
  amount: string;
  rule: RecurringRule;
  dueDate: string;
}

const todayInput = () => format(new Date(), "yyyy-MM-dd");

function emptySubscriptionDraft(): SubscriptionFormDraft {
  return {
    title: "",
    category: "Hóa đơn",
    amount: "",
    rule: "monthly",
    dueDate: todayInput(),
  };
}

function draftFromSubscription(sub: FinanceSubscriptionItem): SubscriptionFormDraft {
  return {
    title: sub.title,
    category: sub.category,
    amount: String(sub.amount),
    rule: (sub.recurringRule as RecurringRule) || "monthly",
    dueDate: sub.dueDate ? fmtDate(sub.dueDate, "yyyy-MM-dd") : "",
  };
}

function parseSubscriptionDraft(
  draft: SubscriptionFormDraft,
  fallbackCategory = "Hóa đơn",
):
  | {
      ok: true;
      value: {
        title: string;
        category: string;
        amount: number;
        rule: RecurringRule;
        dueDate: string | null;
      };
    }
  | { ok: false; error: string } {
  const title = draft.title.trim();
  const category = draft.category.trim() || fallbackCategory;
  const amount = parseFinanceInputNumber(draft.amount);
  const trimmedDueDate = draft.dueDate.trim();
  const dueDate = trimmedDueDate ? parseDateInputToIso(trimmedDueDate) : null;

  if (!title) return { ok: false, error: "Nhập tên khoản chi định kỳ" };
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Nhập số tiền hợp lệ" };
  }
  if (trimmedDueDate && !dueDate) {
    return { ok: false, error: "Ngày kỳ tới không hợp lệ" };
  }

  return { ok: true, value: { title, category, amount, rule: draft.rule, dueDate } };
}

interface SubscriptionFormFieldsProps {
  draft: SubscriptionFormDraft;
  displayCurrency: "VND" | "USD";
  amountStep: string;
  compact?: boolean;
  onFieldChange: <K extends keyof SubscriptionFormDraft>(
    field: K,
    value: SubscriptionFormDraft[K],
  ) => void;
}

function SubscriptionFormFields({
  draft,
  displayCurrency,
  amountStep,
  compact = false,
  onFieldChange,
}: SubscriptionFormFieldsProps) {
  const h = compact ? "h-7 text-xs" : "h-8 text-xs";
  const gridGap = compact ? "gap-1.5" : "gap-2";
  const labelSpace = compact ? "space-y-0.5" : "space-y-1";

  return (
    <>
      <Input
        value={draft.title}
        onChange={(e) => onFieldChange("title", e.target.value)}
        placeholder={compact ? "Tên khoản chi" : "Tên khoản chi (vd: Netflix, Tiền nhà, Gym)"}
        className={h}
      />
      <div className={`grid grid-cols-2 ${gridGap}`}>
        <Input
          value={draft.category}
          onChange={(e) => onFieldChange("category", e.target.value)}
          list="finance-category-list"
          placeholder="Danh mục"
          className={h}
        />
        <Input
          type="number"
          min="1"
          step={amountStep}
          value={draft.amount}
          onChange={(e) => onFieldChange("amount", e.target.value)}
          placeholder={compact ? "Số tiền" : `Số tiền (${displayCurrency})`}
          className={h}
        />
      </div>
      <div className={`grid grid-cols-2 ${gridGap}`}>
        <div className={labelSpace}>
          <span className="block text-[10px] text-muted-foreground">Chu kỳ</span>
          <Select
            value={draft.rule}
            onValueChange={(v) => onFieldChange("rule", v as RecurringRule)}
          >
            <SelectTrigger className={h}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="monthly">Hàng tháng</SelectItem>
              <SelectItem value="yearly">Hàng năm</SelectItem>
              <SelectItem value="weekly">Hàng tuần</SelectItem>
              <SelectItem value="daily">Hàng ngày</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className={labelSpace}>
          <span className="block text-[10px] text-muted-foreground">Kỳ tới</span>
          <Input
            type="date"
            value={draft.dueDate}
            onChange={(e) => onFieldChange("dueDate", e.target.value)}
            aria-label="Kỳ tới"
            className={h}
          />
        </div>
      </div>
    </>
  );
}

interface FinanceRecurringCardProps {
  subscriptions: FinanceSubscriptionItem[];
  financeItems?: ItemDTO[];
  displayCurrency: "VND" | "USD";
  domainId?: string;
}

export function FinanceRecurringCard({
  subscriptions,
  financeItems = [],
  displayCurrency,
  domainId,
}: FinanceRecurringCardProps) {
  const createItem = useCreateItem();
  const updateItem = useUpdateItem();

  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<SubscriptionFormDraft>(emptySubscriptionDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<SubscriptionFormDraft>(emptySubscriptionDraft);

  const totalMonthlySubs = subscriptions.reduce(
    (sum, sub) => sum + (sub.monthlyEquivalent || 0),
    0,
  );
  const amountStep = displayCurrency === "VND" ? "10000" : "0.01";

  function getExistingMeta(subId: string): ItemMetadata {
    const existingItem = financeItems.find((item) => item.id === subId);
    return existingItem?.metadata ? { ...existingItem.metadata } : {};
  }

  async function handleCreateRecurring(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseSubscriptionDraft(createDraft);
    if (!parsed.ok) {
      notify.error(parsed.error);
      return;
    }
    const { title, category, amount, rule, dueDate } = parsed.value;

    try {
      await createItem.mutateAsync({
        type: "finance",
        title,
        status: "active",
        ...(domainId ? { domainId } : {}),
        ...(dueDate ? { dueDate } : {}),
        metadata: {
          kind: "subscription",
          amount,
          currency: displayCurrency,
          recurring: rule,
          category,
        },
      });
      setCreateDraft(emptySubscriptionDraft());
      setCreateOpen(false);
      notify.success("Đã thêm chi phí định kỳ", title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể thêm chi phí định kỳ"));
    }
  }

  async function handleSaveEdit(sub: FinanceSubscriptionItem) {
    const parsed = parseSubscriptionDraft(editDraft, sub.category || "Hóa đơn");
    if (!parsed.ok) {
      notify.error(parsed.error);
      return;
    }
    const { title, category, amount, rule, dueDate } = parsed.value;
    const existingMeta = getExistingMeta(sub.id);
    const subCurrency = sub.currency || displayCurrency;

    try {
      await updateItem.mutateAsync({
        id: sub.id,
        title,
        dueDate,
        metadata: {
          ...existingMeta,
          kind: "subscription",
          amount,
          currency: subCurrency,
          recurring: rule,
          category,
        },
      });
      setEditingId(null);
      notify.success("Đã cập nhật chi phí định kỳ", title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể cập nhật chi phí định kỳ"));
    }
  }

  async function handleArchiveRecurring(sub: FinanceSubscriptionItem) {
    try {
      await updateItem.mutateAsync({ id: sub.id, status: "archived" });
      if (editingId === sub.id) setEditingId(null);
      notify.success("Đã lưu trữ chi phí định kỳ", sub.title);
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể lưu trữ chi phí định kỳ"));
    }
  }

  return (
    <SectionCard
      title="Chi phí định kỳ"
      icon="Repeat"
      action={
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
            {formatCurrency(totalMonthlySubs, displayCurrency)}/tháng
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => {
              setCreateOpen((open) => {
                if (!open) setCreateDraft(emptySubscriptionDraft());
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
          onSubmit={handleCreateRecurring}
          className="mb-3 space-y-2 rounded-xl border border-border/60 bg-muted/30 p-2.5"
        >
          <SubscriptionFormFields
            draft={createDraft}
            displayCurrency={displayCurrency}
            amountStep={amountStep}
            onFieldChange={(field, value) =>
              setCreateDraft((prev) => ({ ...prev, [field]: value }))
            }
          />
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setCreateDraft(emptySubscriptionDraft());
                setCreateOpen(false);
              }}
              className="h-8 px-2 text-xs"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={createItem.isPending}
              className="h-8 px-3 text-xs"
            >
              Lưu
            </Button>
          </div>
        </form>
      )}

      {subscriptions.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Chưa có khoản chi định kỳ nào. Nhấn &ldquo;+ Thêm&rdquo; để theo dõi Netflix, tiền nhà,
          gym...
        </p>
      ) : (
        <div className="space-y-2">
          {subscriptions.map((sub) => {
            const isEditing = editingId === sub.id;
            const cycleLabel =
              CYCLE_LABELS[sub.recurringRule as RecurringRule] || sub.recurringRule;
            const subCurrency = sub.currency || displayCurrency;
            const nextDueLabel = sub.dueDate ? fmtDate(sub.dueDate, "dd/MM") : "";

            if (isEditing) {
              return (
                <div
                  key={sub.id}
                  className="space-y-2 rounded-xl border border-border/60 bg-muted/25 p-2.5 text-xs"
                >
                  <SubscriptionFormFields
                    draft={editDraft}
                    displayCurrency={subCurrency as "VND" | "USD"}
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
                      onClick={() => setEditingId(null)}
                      className="h-7 px-2 text-xs"
                    >
                      Hủy
                    </Button>
                    <Button
                      size="sm"
                      disabled={updateItem.isPending}
                      onClick={() => handleSaveEdit(sub)}
                      className="h-7 px-2.5 text-xs"
                    >
                      Lưu
                    </Button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={sub.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/50 bg-background/50 p-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{sub.title}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {sub.category} · {cycleLabel}
                    {nextDueLabel ? ` · Kỳ tới: ${nextDueLabel}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">
                      {formatCurrency(sub.monthlyEquivalent, subCurrency)}/mo
                    </p>
                    {sub.recurringRule !== "monthly" && (
                      <p className="text-[10px] tabular-nums text-muted-foreground">
                        ({formatCurrency(sub.amount, subCurrency)})
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(sub.id);
                      setEditDraft(draftFromSubscription(sub));
                    }}
                    aria-label={`Edit recurring ${sub.title}`}
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Icon name="Pencil" className="h-3 w-3" />
                  </button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <button
                        type="button"
                        disabled={updateItem.isPending}
                        aria-label={`Delete recurring ${sub.title}`}
                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-rose-500"
                      >
                        <Icon name="Trash2" className="h-3 w-3" />
                      </button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Lưu trữ chi phí định kỳ?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Khoản chi &ldquo;{sub.title}&rdquo; sẽ được ẩn khỏi danh sách chi phí định
                          kỳ và tổng cố định hàng tháng.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Hủy</AlertDialogCancel>
                        <AlertDialogAction onClick={() => handleArchiveRecurring(sub)}>
                          Xác nhận xóa
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
