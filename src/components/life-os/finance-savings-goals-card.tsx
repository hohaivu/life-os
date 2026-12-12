"use client";

import { useState } from "react";
import {
  useCreateFinanceTransaction,
  useCreateItem,
  useUpdateItem,
  type FinanceSavingsGoal,
} from "@/lib/hooks";
import { formatCurrency } from "@/lib/currency";
import { notify } from "@/lib/toast";
import type { ItemDTO, ItemMetadata } from "@/types/life-os";
import { Icon } from "./icon";
import { SectionCard } from "./layout";
import { FinanceCommitmentListState, type FinanceQueryState } from "./finance-commitment-shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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

type GoalActionMode = { id: string; type: "contribute" } | { id: string; type: "edit" } | null;

interface FinanceSavingsGoalsCardProps {
  savingsGoals: FinanceSavingsGoal[];
  financeItems: ItemDTO[];
  domainId?: string;
  displayCurrency: "VND" | "USD";
  defaultOccurredAt: string;
  status?: FinanceQueryState;
  onRetry?: () => void;
  onOpenDetail: (id: string) => void;
}

export function FinanceSavingsGoalsCard({
  savingsGoals,
  financeItems,
  domainId,
  displayCurrency,
  defaultOccurredAt,
  status = "ready",
  onRetry,
  onOpenDetail,
}: FinanceSavingsGoalsCardProps) {
  const createItem = useCreateItem();
  const updateItem = useUpdateItem();
  const createTx = useCreateFinanceTransaction();

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newCurrent, setNewCurrent] = useState("");

  // Active row action state
  const [actionMode, setActionMode] = useState<GoalActionMode>(null);
  const [contributeAmount, setContributeAmount] = useState("");
  const [recordTransaction, setRecordTransaction] = useState(true);
  const [editTitle, setEditTitle] = useState("");
  const [editTarget, setEditTarget] = useState("");
  const [editCurrent, setEditCurrent] = useState("");

  function getExistingMeta(goalId: string): ItemMetadata {
    const existingItem = financeItems.find((item) => item.id === goalId);
    return existingItem?.metadata ? { ...existingItem.metadata } : {};
  }

  async function handleCreateGoal(e: React.FormEvent) {
    e.preventDefault();
    const title = newTitle.trim();
    const target = Number(newTarget.replace(/[,\s]/g, ""));
    const current = newCurrent.trim() ? Number(newCurrent.replace(/[,\s]/g, "")) : 0;

    if (!title) {
      notify.error("Nhập tên mục tiêu tiết kiệm");
      return;
    }
    if (!Number.isFinite(target) || target <= 0) {
      notify.error("Nhập số tiền mục tiêu hợp lệ");
      return;
    }
    if (!Number.isFinite(current) || current < 0) {
      notify.error("Số tiền đã tích lũy không hợp lệ");
      return;
    }

    try {
      await createItem.mutateAsync({
        title,
        type: "finance",
        status: "active",
        ...(domainId ? { domainId } : {}),
        metadata: {
          kind: "goal",
          target,
          amount: target,
          current,
          currency: displayCurrency,
        },
      });
      setNewTitle("");
      setNewTarget("");
      setNewCurrent("");
      setCreateOpen(false);
      notify.success("Đã tạo mục tiêu tiết kiệm", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể tạo mục tiêu");
    }
  }

  async function handleContribute(goal: FinanceSavingsGoal) {
    const delta = Number(contributeAmount.replace(/[,\s]/g, ""));
    if (!Number.isFinite(delta) || delta <= 0) {
      notify.error("Nhập số tiền nạp thêm hợp lệ");
      return;
    }
    const goalCurrency = (goal.currency || displayCurrency) as "VND" | "USD";
    const existingMeta = getExistingMeta(goal.id);
    const nextCurrent = goal.current + delta;

    try {
      await updateItem.mutateAsync({
        id: goal.id,
        metadata: {
          ...existingMeta,
          kind: "goal",
          target: goal.target,
          amount: goal.target,
          current: nextCurrent,
          currency: goalCurrency,
        },
      });
      if (recordTransaction) {
        await createTx.mutateAsync({
          kind: "saving",
          amount: delta,
          currency: goalCurrency,
          category: "Tiết kiệm",
          note: `Nạp mục tiêu: ${goal.title}`,
          occurredAt: defaultOccurredAt,
        });
      }
      setActionMode(null);
      setContributeAmount("");
      notify.success("Đã nạp vào mục tiêu tiết kiệm", goal.title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể nạp thêm vào mục tiêu");
    }
  }

  async function handleSaveEdit(goal: FinanceSavingsGoal) {
    const title = editTitle.trim();
    const target = Number(editTarget.replace(/[,\s]/g, ""));
    const current = Number(editCurrent.replace(/[,\s]/g, ""));
    if (!title) {
      notify.error("Nhập tên mục tiêu hợp lệ");
      return;
    }
    if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(current) || current < 0) {
      notify.error("Nhập số tiền mục tiêu và hiện có hợp lệ");
      return;
    }
    const existingMeta = getExistingMeta(goal.id);
    const goalCurrency = goal.currency || displayCurrency;

    try {
      await updateItem.mutateAsync({
        id: goal.id,
        title,
        metadata: {
          ...existingMeta,
          kind: "goal",
          target,
          amount: target,
          current,
          currency: goalCurrency,
        },
      });
      setActionMode(null);
      notify.success("Đã cập nhật mục tiêu tiết kiệm", title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể cập nhật mục tiêu");
    }
  }

  async function handleArchiveGoal(goal: FinanceSavingsGoal) {
    try {
      await updateItem.mutateAsync({ id: goal.id, status: "archived" });
      if (actionMode?.id === goal.id) setActionMode(null);
      notify.success("Đã lưu trữ mục tiêu", goal.title);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Không thể xóa mục tiêu");
    }
  }

  const amountStep = displayCurrency === "VND" ? "50000" : "1";

  return (
    <SectionCard
      title="Mục tiêu tiết kiệm"
      icon="Target"
      action={
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1 text-xs"
          onClick={() => setCreateOpen((v) => !v)}
        >
          <Icon name="Plus" className="h-3 w-3" />
          Thêm mục tiêu
        </Button>
      }
    >
      {createOpen && (
        <form
          onSubmit={handleCreateGoal}
          className="mb-3 space-y-2 rounded-xl border border-border/60 bg-muted/30 p-3"
        >
          <div className="grid gap-2 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Tên mục tiêu (vd: Quỹ khẩn cấp)"
                className="h-8 text-xs"
              />
            </div>
            <div className="sm:col-span-4">
              <Input
                type="number"
                min="1"
                step={amountStep}
                value={newTarget}
                onChange={(e) => setNewTarget(e.target.value)}
                placeholder={`Mục tiêu (${displayCurrency})`}
                className="h-8 text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <Input
                type="number"
                min="0"
                step={amountStep}
                value={newCurrent}
                onChange={(e) => setNewCurrent(e.target.value)}
                placeholder="Đã có (tùy chọn)"
                className="h-8 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCreateOpen(false)}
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

      {status !== "ready" || savingsGoals.length === 0 ? (
        <FinanceCommitmentListState
          state={status}
          loadingLabel="Đang tải mục tiêu tiết kiệm..."
          errorLabel="Không thể tải mục tiêu tiết kiệm."
          emptyLabel='Chưa có mục tiêu tiết kiệm nào. Nhấn "+ Thêm mục tiêu" để bắt đầu tích lũy.'
          onRetry={onRetry}
        />
      ) : (
        <div className="space-y-3">
          {savingsGoals.map((goal) => {
            const pct =
              goal.target > 0 ? Math.min(100, Math.round((goal.current / goal.target) * 100)) : 0;
            const goalCurrency = goal.currency || displayCurrency;
            const isContributing = actionMode?.id === goal.id && actionMode.type === "contribute";
            const isEditing = actionMode?.id === goal.id && actionMode.type === "edit";

            return (
              <div
                key={goal.id}
                className="rounded-xl border border-border/50 bg-background/50 p-3"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(goal.id)}
                    className="truncate font-semibold hover:text-blue-600"
                  >
                    {goal.title}
                  </button>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatCurrency(goal.current, goalCurrency)} /{" "}
                    {formatCurrency(goal.target, goalCurrency)} ({pct}%)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-500 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {!isContributing && !isEditing && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setActionMode({ id: goal.id, type: "contribute" });
                          setContributeAmount("");
                          setRecordTransaction(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <Icon name="Plus" className="h-3 w-3" />
                        Nạp thêm
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionMode({ id: goal.id, type: "edit" });
                          setEditTitle(goal.title);
                          setEditTarget(String(goal.target || 0));
                          setEditCurrent(String(goal.current || 0));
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
                          aria-label={`Delete goal ${goal.title}`}
                          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-rose-500"
                        >
                          <Icon name="Trash2" className="h-3 w-3" />
                          Xóa
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Lưu trữ mục tiêu tiết kiệm?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Mục tiêu &ldquo;{goal.title}&rdquo; sẽ được ẩn khỏi danh sách đang theo
                            dõi (lịch sử giao dịch vẫn được giữ nguyên).
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Hủy</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleArchiveGoal(goal)}>
                            Xác nhận xóa
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                )}

                {isContributing && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-2.5">
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min="1"
                        step={amountStep}
                        value={contributeAmount}
                        onChange={(e) => setContributeAmount(e.target.value)}
                        className="h-7 flex-1 text-xs"
                        placeholder={`Số tiền nạp thêm (${goalCurrency})`}
                      />
                      <Button
                        size="sm"
                        disabled={updateItem.isPending || createTx.isPending}
                        onClick={() => handleContribute(goal)}
                        className="h-7 px-2.5 text-xs"
                      >
                        Nạp
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActionMode(null)}
                        className="h-7 px-2 text-xs"
                      >
                        Hủy
                      </Button>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <Checkbox
                        checked={recordTransaction}
                        onCheckedChange={(checked) => setRecordTransaction(checked === true)}
                      />
                      <span>Ghi vào giao dịch tiết kiệm tháng này</span>
                    </label>
                  </div>
                )}

                {isEditing && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border/50 bg-muted/25 p-2.5">
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Tên mục tiêu"
                      />
                      <Input
                        type="number"
                        min="1"
                        step={amountStep}
                        value={editTarget}
                        onChange={(e) => setEditTarget(e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Mục tiêu"
                      />
                      <Input
                        type="number"
                        min="0"
                        step={amountStep}
                        value={editCurrent}
                        onChange={(e) => setEditCurrent(e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Hiện có"
                      />
                    </div>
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
                        onClick={() => handleSaveEdit(goal)}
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
