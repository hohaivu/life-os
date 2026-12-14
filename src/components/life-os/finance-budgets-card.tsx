"use client";

import { useState } from "react";
import { useDeleteFinanceBudget, useUpsertFinanceBudget } from "@/lib/hooks";
import { formatCurrency } from "@/lib/currency";
import { getErrorMessage } from "@/lib/api";
import { notify } from "@/lib/toast";
import type { EnvelopeType } from "@/lib/validators";
import type { FinanceBudgetItem } from "@/types/life-os";
import { Icon } from "./icon";
import { SectionCard } from "./layout";
import { FinanceCommitmentListState, type FinanceQueryState } from "./finance-commitment-shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ENVELOPE_LABELS: Record<EnvelopeType, string> = {
  category: "Danh mục",
  flexible: "Quỹ linh hoạt",
  seasonal: "Quỹ mùa",
};

const NORMAL_BAR = "#10b981";

export function FinanceBudgetsCard({
  budgets,
  monthKey,
  monthLabel,
  displayCurrency,
  status,
  onRetry,
}: {
  budgets: FinanceBudgetItem[];
  monthKey: string;
  monthLabel: string;
  displayCurrency: "VND" | "USD";
  status: FinanceQueryState;
  onRetry: () => void;
}) {
  const upsertBudget = useUpsertFinanceBudget();
  const deleteBudget = useDeleteFinanceBudget();

  const [budgetFormOpen, setBudgetFormOpen] = useState(false);
  const [budgetCategory, setBudgetCategory] = useState("Ăn uống");
  const [budgetLimit, setBudgetLimit] = useState("");
  // Unset until the owner picks a type, so updating a limit keeps the stored type.
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>();
  const existingType = budgets.find((b) => b.category === budgetCategory.trim())?.envelopeType;

  async function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    const limit = Number(budgetLimit.replace(/[,\s]/g, ""));
    if (!Number.isFinite(limit) || limit < 0 || !budgetCategory.trim()) {
      notify.error("Nhập danh mục và hạn mức hợp lệ");
      return;
    }
    try {
      await upsertBudget.mutateAsync({
        month: monthKey,
        category: budgetCategory.trim(),
        limitAmount: limit,
        currency: displayCurrency,
        ...(envelopeType && { envelopeType }),
      });
      setBudgetLimit("");
      setEnvelopeType(undefined);
      setBudgetFormOpen(false);
      notify.success("Đã lưu hạn mức tháng");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể lưu hạn mức"));
    }
  }

  async function handleDeleteBudget(id: string) {
    try {
      await deleteBudget.mutateAsync(id);
      notify.success("Đã xóa hạn mức");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể xóa hạn mức"));
    }
  }

  return (
    <SectionCard
      title="Hạn mức chi tiêu tháng"
      icon="PieChart"
      action={
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1 text-xs"
          onClick={() => setBudgetFormOpen((v) => !v)}
        >
          <Icon name="Plus" className="h-3 w-3" />+ Đặt hạn mức tháng
        </Button>
      }
    >
      {budgetFormOpen && (
        <form
          onSubmit={handleSaveBudget}
          className="mb-3 grid gap-2 rounded-xl border border-border/60 bg-muted/30 p-3 sm:grid-cols-12"
        >
          <div className="sm:col-span-4">
            <Input
              value={budgetCategory}
              onChange={(e) => setBudgetCategory(e.target.value)}
              list="finance-category-list"
              placeholder="Danh mục"
              className="h-8 text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <Select
              value={envelopeType ?? existingType ?? "category"}
              onValueChange={(v) => setEnvelopeType(v as EnvelopeType)}
            >
              <SelectTrigger className="h-8 text-xs" aria-label="Loại hạn mức">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ENVELOPE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value} className="text-xs">
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-3">
            <Input
              type="number"
              min="0"
              step={displayCurrency === "VND" ? "50000" : "1"}
              value={budgetLimit}
              onChange={(e) => setBudgetLimit(e.target.value)}
              placeholder={`Hạn mức (${displayCurrency})`}
              className="h-8 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <Button
              type="submit"
              size="sm"
              disabled={upsertBudget.isPending}
              className="h-8 w-full text-xs"
            >
              Lưu
            </Button>
          </div>
        </form>
      )}

      {status !== "ready" || budgets.length === 0 ? (
        <FinanceCommitmentListState
          state={status}
          loadingLabel="Đang tải hạn mức tháng..."
          errorLabel="Không thể tải hạn mức chi tiêu."
          emptyLabel={`Chưa đặt hạn mức nào cho tháng ${monthLabel}. Nhấn "+ Đặt hạn mức tháng" để bắt đầu.`}
          onRetry={onRetry}
        />
      ) : (
        <div className="space-y-3">
          {budgets.map((b) => {
            const isFund = b.envelopeType !== "category";
            const pct = Math.min(100, Math.max(0, Math.round(b.percent || 0)));
            // Funds stay neutral: an overspent fund carries into next month, not a warning.
            const over = !isFund && b.spent > b.limitAmount && b.limitAmount > 0;
            const near = !isFund && !over && pct >= 80;
            const barColor = over ? "#f97316" : near ? "#f59e0b" : NORMAL_BAR;
            return (
              <div key={b.id} className="rounded-xl border border-border/50 bg-background/50 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{b.category}</span>
                    {isFund && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        {ENVELOPE_LABELS[b.envelopeType as EnvelopeType] ?? b.envelopeType}
                      </Badge>
                    )}
                    {over && (
                      <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-medium text-orange-700 dark:text-orange-300">
                        Vượt hạn mức
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums text-muted-foreground">
                      {formatCurrency(b.spent, displayCurrency)} /{" "}
                      {formatCurrency(b.available, displayCurrency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteBudget(b.id)}
                      aria-label={`Delete budget ${b.category}`}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Icon name="Trash2" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {isFund && b.available <= 0 ? (
                  // No positive availability: a percentage would read "0% used", so show the signed balance.
                  <p className="text-[10px] text-muted-foreground">
                    Số dư: {formatCurrency(b.remaining, displayCurrency)}
                  </p>
                ) : (
                  <>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: barColor }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                      <span>{Math.round(b.percent || 0)}% đã dùng</span>
                      <span>
                        Còn lại:{" "}
                        {formatCurrency(
                          isFund ? b.remaining : Math.max(0, b.remaining),
                          displayCurrency,
                        )}
                      </span>
                    </div>
                  </>
                )}
                {isFund && b.carryoverAmount !== 0 && (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Chuyển từ tháng trước: {formatCurrency(b.carryoverAmount, displayCurrency)}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
