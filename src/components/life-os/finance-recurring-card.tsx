"use client";

import { useState } from "react";
import {
  useCreateFinanceTransaction,
  useDeleteFinanceTransaction,
  useUpdateFinanceTransaction,
  type FinanceSubscriptionItem,
} from "@/lib/hooks";
import { formatCurrency } from "@/lib/currency";
import { notify } from "@/lib/toast";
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

interface FinanceRecurringCardProps {
  subscriptions: FinanceSubscriptionItem[];
  displayCurrency: "VND" | "USD";
  defaultOccurredAt: string;
}

export function FinanceRecurringCard({
  subscriptions,
  displayCurrency,
  defaultOccurredAt,
}: FinanceRecurringCardProps) {
  const createTx = useCreateFinanceTransaction();
  const updateTx = useUpdateFinanceTransaction();
  const deleteTx = useDeleteFinanceTransaction();

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("Hóa đơn");
  const [newAmount, setNewAmount] = useState("");
  const [newRule, setNewRule] = useState<RecurringRule>("monthly");

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editRule, setEditRule] = useState<RecurringRule>("monthly");

  const totalMonthlySubs = subscriptions.reduce(
    (sum, sub) => sum + (sub.monthlyEquivalent || 0),
    0,
  );
  const amountStep = displayCurrency === "VND" ? "10000" : "0.01";

  async function handleCreateRecurring(e: React.FormEvent) {
    e.preventDefault();
    const title = newTitle.trim();
    const category = newCategory.trim() || "Hóa đơn";
    const amount = Number(newAmount.replace(/[,\s]/g, ""));

    if (!title) {
      notify.error("Nhập tên khoản chi định kỳ");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      notify.error("Nhập số tiền hợp lệ");
      return;
    }

    try {
      await createTx.mutateAsync({
        kind: "expense",
        amount,
        currency: displayCurrency,
        category,
        note: title,
        recurringRule: newRule,
        occurredAt: defaultOccurredAt,
      });
      setNewTitle("");
      setNewAmount("");
      setNewRule("monthly");
      setCreateOpen(false);
      notify.success("Đã thêm chi phí định kỳ", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể thêm chi phí định kỳ");
    }
  }

  async function handleSaveEdit(sub: FinanceSubscriptionItem) {
    const title = editTitle.trim();
    const category = editCategory.trim() || sub.category;
    const amount = Number(editAmount.replace(/[,\s]/g, ""));

    if (!title) {
      notify.error("Nhập tên khoản chi định kỳ");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      notify.error("Nhập số tiền hợp lệ");
      return;
    }

    try {
      await updateTx.mutateAsync({
        id: sub.id,
        note: title,
        category,
        amount,
        recurringRule: editRule,
      });
      setEditingId(null);
      notify.success("Đã cập nhật chi phí định kỳ", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể cập nhật chi phí định kỳ");
    }
  }

  async function handleDeleteRecurring(sub: FinanceSubscriptionItem) {
    try {
      await deleteTx.mutateAsync(sub.id);
      if (editingId === sub.id) setEditingId(null);
      notify.success("Đã xóa chi phí định kỳ", sub.title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể xóa chi phí định kỳ");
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
            onClick={() => setCreateOpen((v) => !v)}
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
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Tên khoản chi (vd: Netflix, Tiền nhà, Gym)"
            className="h-8 text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              list="finance-category-list"
              placeholder="Danh mục"
              className="h-8 text-xs"
            />
            <Input
              type="number"
              min="1"
              step={amountStep}
              value={newAmount}
              onChange={(e) => setNewAmount(e.target.value)}
              placeholder={`Số tiền (${displayCurrency})`}
              className="h-8 text-xs"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Select value={newRule} onValueChange={(v) => setNewRule(v as RecurringRule)}>
              <SelectTrigger className="h-8 flex-1 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">Hàng tháng</SelectItem>
                <SelectItem value="yearly">Hàng năm</SelectItem>
                <SelectItem value="weekly">Hàng tuần</SelectItem>
                <SelectItem value="daily">Hàng ngày</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCreateOpen(false)}
              className="h-8 px-2 text-xs"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={createTx.isPending}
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

            if (isEditing) {
              return (
                <div
                  key={sub.id}
                  className="space-y-2 rounded-xl border border-border/60 bg-muted/25 p-2.5 text-xs"
                >
                  <Input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Tên khoản chi"
                    className="h-7 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      list="finance-category-list"
                      placeholder="Danh mục"
                      className="h-7 text-xs"
                    />
                    <Input
                      type="number"
                      min="1"
                      step={amountStep}
                      value={editAmount}
                      onChange={(e) => setEditAmount(e.target.value)}
                      placeholder="Số tiền"
                      className="h-7 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <Select value={editRule} onValueChange={(v) => setEditRule(v as RecurringRule)}>
                      <SelectTrigger className="h-7 flex-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="monthly">Hàng tháng</SelectItem>
                        <SelectItem value="yearly">Hàng năm</SelectItem>
                        <SelectItem value="weekly">Hàng tuần</SelectItem>
                        <SelectItem value="daily">Hàng ngày</SelectItem>
                      </SelectContent>
                    </Select>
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
                      disabled={updateTx.isPending}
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
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">
                      {formatCurrency(sub.monthlyEquivalent, displayCurrency)}/mo
                    </p>
                    {sub.recurringRule !== "monthly" && (
                      <p className="text-[10px] tabular-nums text-muted-foreground">
                        ({formatCurrency(sub.amount, displayCurrency)})
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(sub.id);
                      setEditTitle(sub.title);
                      setEditCategory(sub.category);
                      setEditAmount(String(sub.amount));
                      setEditRule((sub.recurringRule as RecurringRule) || "monthly");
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
                        disabled={deleteTx.isPending}
                        aria-label={`Delete recurring ${sub.title}`}
                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-rose-500"
                      >
                        <Icon name="Trash2" className="h-3 w-3" />
                      </button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Xóa chi phí định kỳ?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Khoản chi &ldquo;{sub.title}&rdquo; sẽ bị xóa khỏi danh sách chi phí định
                          kỳ và tổng chi tháng này.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Hủy</AlertDialogCancel>
                        <AlertDialogAction onClick={() => handleDeleteRecurring(sub)}>
                          Xóa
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
