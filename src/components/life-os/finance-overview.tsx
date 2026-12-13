"use client";

import { useState } from "react";
import { useLifeOS } from "@/store/life-os";
import {
  useFinanceSummary,
  useCreateFinanceTransaction,
  useDeleteFinanceTransaction,
  useUpsertFinanceBudget,
  useDeleteFinanceBudget,
  useItems,
} from "@/lib/hooks";
import { Icon } from "./icon";
import { parseFinanceInputNumber } from "@/lib/finance-commitments";
import { SectionCard } from "./layout";
import { FinanceSavingsGoalsCard } from "./finance-savings-goals-card";
import { FinanceRecurringCard } from "./finance-recurring-card";
import { FinanceInstallmentsCard } from "./finance-installments-card";
import { FinanceSafeToSpendCard } from "./finance-safe-to-spend-card";
import {
  FinanceCommitmentListState,
  FinanceKpiTile,
  getFinanceQueryState,
} from "./finance-commitment-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency } from "@/lib/currency";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { addMonths, subMonths, format } from "date-fns";

const CATEGORY_SUGGESTIONS = [
  "Ăn uống",
  "Di chuyển",
  "Nhà cửa",
  "Hóa đơn",
  "Sức khỏe",
  "Giải trí",
  "Học tập",
  "Lương",
  "Thưởng",
  "Tiết kiệm",
  "Khác",
];

function parseMonthKey(monthKey: string | null): Date {
  if (monthKey && /^\d{4}-\d{2}$/.test(monthKey)) {
    const [y, m] = monthKey.split("-").map(Number);
    return new Date(y, m - 1, 1);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

export function FinanceOverview({ domainId }: { domainId?: string }) {
  const { financeMonth, setFinanceMonth, currency: storeCurrency, openItemDetail } = useLifeOS();

  const activeDate = parseMonthKey(financeMonth);
  const monthKey = format(activeDate, "yyyy-MM");
  const monthLabel = format(activeDate, "MM/yyyy");
  const currentMonthKey = format(new Date(), "yyyy-MM");
  const defaultOccurredAt =
    monthKey === currentMonthKey
      ? new Date().toISOString()
      : new Date(activeDate.getFullYear(), activeDate.getMonth(), 15, 12, 0, 0).toISOString();

  const {
    data: summary,
    isLoading,
    isError: isSummaryError,
    refetch: refetchSummary,
  } = useFinanceSummary(monthKey);
  const { data: financeItemsData } = useItems({
    type: "finance",
    status: "active,done",
    ...(domainId ? { domain: domainId } : {}),
  });

  const createTx = useCreateFinanceTransaction();
  const deleteTx = useDeleteFinanceTransaction();
  const upsertBudget = useUpsertFinanceBudget();
  const deleteBudget = useDeleteFinanceBudget();

  // Quick Log Bar state
  const [txKind, setTxKind] = useState<"expense" | "income" | "saving">("expense");
  const [txAmount, setTxAmount] = useState("");
  const [txCategory, setTxCategory] = useState("Ăn uống");
  const [txNote, setTxNote] = useState("");
  const [txRecurringRule, setTxRecurringRule] = useState<
    "one-time" | "daily" | "weekly" | "monthly" | "yearly"
  >("one-time");

  // Inline budget form state
  const [budgetFormOpen, setBudgetFormOpen] = useState(false);
  const [budgetCategory, setBudgetCategory] = useState("Ăn uống");
  const [budgetLimit, setBudgetLimit] = useState("");

  const displayCurrency = (summary?.currency || storeCurrency || "VND") as "VND" | "USD";
  const summaryStatus = getFinanceQueryState(isLoading, isSummaryError, Boolean(summary));
  const totals = summary?.totals || { income: 0, expense: 0, saving: 0, net: 0, fixedMonthly: 0 };
  const budgets = summary?.budgets || [];
  const subscriptions = summary?.subscriptions || [];
  const installments = summary?.installments || [];
  const transactions = summary?.transactions || [];
  const savingsGoals = summary?.savingsGoals || [];
  const financeItems = financeItemsData?.items || [];

  function shiftMonth(delta: -1 | 1) {
    const next = delta === 1 ? addMonths(activeDate, 1) : subMonths(activeDate, 1);
    setFinanceMonth(format(next, "yyyy-MM"));
  }

  async function handleCreateTx(e: React.FormEvent) {
    e.preventDefault();
    const numericAmount = parseFinanceInputNumber(txAmount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      notify.error("Nhập số tiền hợp lệ");
      return;
    }
    const category = txCategory.trim() || "Khác";

    try {
      await createTx.mutateAsync({
        kind: txKind,
        amount: numericAmount,
        currency: displayCurrency,
        category,
        note: txNote.trim() || undefined,
        occurredAt: defaultOccurredAt,
        ...(txKind === "expense" && txRecurringRule !== "one-time"
          ? { recurringRule: txRecurringRule }
          : {}),
      });
      setTxAmount("");
      setTxNote("");
      setTxRecurringRule("one-time");
      notify.success("Đã ghi nhận giao dịch");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể ghi nhận giao dịch"));
    }
  }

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
      });
      setBudgetLimit("");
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

  async function handleDeleteTx(id: string) {
    try {
      await deleteTx.mutateAsync(id);
      notify.success("Đã xóa giao dịch");
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể xóa giao dịch"));
    }
  }

  return (
    <div className="space-y-4">
      <FinanceSafeToSpendCard />

      {/* Month switcher & Quick Log Bar */}
      <SectionCard className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 to-transparent">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600">
              <Icon name="Wallet" className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold">Tài chính tháng {monthLabel}</h3>
              <p className="text-[11px] text-muted-foreground">
                Ghi nhanh thu/chi, theo dõi hạn mức danh mục và mục tiêu tiết kiệm
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
            >
              <Icon name="ChevronLeft" className="h-4 w-4" />
            </Button>
            <span className="min-w-[78px] text-center text-sm font-semibold tabular-nums">
              {monthLabel}
            </span>
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
            >
              <Icon name="ChevronRight" className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Quick Log Bar */}
        <form onSubmit={handleCreateTx} className="grid gap-2 sm:grid-cols-12">
          <div className="sm:col-span-2">
            <Select
              value={txKind}
              onValueChange={(v) => {
                const next = v as "expense" | "income" | "saving";
                setTxKind(next);
                if (next !== "expense") setTxRecurringRule("one-time");
              }}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="expense">Chi tiêu</SelectItem>
                <SelectItem value="income">Thu nhập</SelectItem>
                <SelectItem value="saving">Tiết kiệm</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className={txKind === "expense" ? "sm:col-span-2" : "sm:col-span-3"}>
            <Input
              type="number"
              min="1"
              step={displayCurrency === "VND" ? "1000" : "0.01"}
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              placeholder={`Số tiền (${displayCurrency})`}
              className="h-9 text-xs"
            />
          </div>
          <div className={txKind === "expense" ? "sm:col-span-2" : "sm:col-span-3"}>
            <Input
              value={txCategory}
              onChange={(e) => setTxCategory(e.target.value)}
              list="finance-category-list"
              placeholder="Danh mục (vd: Ăn uống)"
              className="h-9 text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <Input
              value={txNote}
              onChange={(e) => setTxNote(e.target.value)}
              placeholder="Ghi chú (vd: Cà phê sáng)"
              className="h-9 text-xs"
            />
          </div>
          {txKind === "expense" && (
            <div className="sm:col-span-2">
              <Select
                value={txRecurringRule}
                onValueChange={(v) =>
                  setTxRecurringRule(v as "one-time" | "daily" | "weekly" | "monthly" | "yearly")
                }
              >
                <SelectTrigger className="h-9 text-xs" aria-label="Chu kỳ chi tiêu">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="one-time">Một lần</SelectItem>
                  <SelectItem value="monthly">Hàng tháng</SelectItem>
                  <SelectItem value="yearly">Hàng năm</SelectItem>
                  <SelectItem value="weekly">Hàng tuần</SelectItem>
                  <SelectItem value="daily">Hàng ngày</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="sm:col-span-1">
            <Button
              type="submit"
              size="sm"
              disabled={createTx.isPending}
              className="h-9 w-full bg-emerald-600 text-xs text-white hover:bg-emerald-700"
            >
              {createTx.isPending ? (
                <Icon name="Loader2" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                "Ghi"
              )}
            </Button>
          </div>
          <datalist id="finance-category-list">
            {CATEGORY_SUGGESTIONS.map((cat) => (
              <option key={cat} value={cat} />
            ))}
          </datalist>
        </form>
      </SectionCard>

      {isSummaryError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <span>Không thể tải dữ liệu tài chính tháng {monthLabel}.</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => void refetchSummary()}
          >
            Thử lại
          </Button>
        </div>
      )}

      {/* Income / Expense / Saving / Net / Fixed Monthly KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <FinanceKpiTile
          label="Thu nhập"
          state={summaryStatus}
          value={formatCurrency(totals.income, displayCurrency)}
          valueClassName="text-emerald-600 dark:text-emerald-400"
        />
        <FinanceKpiTile
          label="Chi tiêu"
          state={summaryStatus}
          value={formatCurrency(totals.expense, displayCurrency)}
          valueClassName="text-amber-600 dark:text-amber-400"
        />
        <FinanceKpiTile
          label="Tiết kiệm"
          state={summaryStatus}
          value={formatCurrency(totals.saving, displayCurrency)}
          valueClassName="text-blue-600 dark:text-blue-400"
        />
        <FinanceKpiTile
          label="Còn lại (Net)"
          state={summaryStatus}
          value={`${totals.net >= 0 ? "+" : "−"}${formatCurrency(Math.abs(totals.net), displayCurrency)}`}
          valueClassName={
            totals.net >= 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-orange-600 dark:text-orange-400"
          }
        />
        <FinanceKpiTile
          label="Cố định/tháng"
          state={summaryStatus}
          value={formatCurrency(totals.fixedMonthly, displayCurrency)}
          valueClassName="text-violet-600 dark:text-violet-400"
        />
      </div>

      {/* Category Budgets + Savings Goals */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Category Budgets */}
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
              <div className="sm:col-span-5">
                <Input
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value)}
                  list="finance-category-list"
                  placeholder="Danh mục"
                  className="h-8 text-xs"
                />
              </div>
              <div className="sm:col-span-5">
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

          {summaryStatus !== "ready" || budgets.length === 0 ? (
            <FinanceCommitmentListState
              state={summaryStatus}
              loadingLabel="Đang tải hạn mức tháng..."
              errorLabel="Không thể tải hạn mức chi tiêu."
              emptyLabel={`Chưa đặt hạn mức nào cho tháng ${monthLabel}. Nhấn "+ Đặt hạn mức tháng" để bắt đầu.`}
              onRetry={() => void refetchSummary()}
            />
          ) : (
            <div className="space-y-3">
              {budgets.map((b) => {
                const pct = Math.min(100, Math.max(0, Math.round(b.percent || 0)));
                const over = b.spent > b.limitAmount && b.limitAmount > 0;
                const near = !over && pct >= 80;
                const barColor = over ? "#f97316" : near ? "#f59e0b" : "#10b981";
                return (
                  <div
                    key={b.id}
                    className="rounded-xl border border-border/50 bg-background/50 p-3"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{b.category}</span>
                        {over && (
                          <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-medium text-orange-700 dark:text-orange-300">
                            Vượt hạn mức
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums text-muted-foreground">
                          {formatCurrency(b.spent, displayCurrency)} /{" "}
                          {formatCurrency(b.limitAmount, displayCurrency)}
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
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: barColor }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                      <span>{Math.round(b.percent || 0)}% đã dùng</span>
                      <span>
                        Còn lại: {formatCurrency(Math.max(0, b.remaining), displayCurrency)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        {/* Savings Goals */}
        <FinanceSavingsGoalsCard
          savingsGoals={savingsGoals}
          financeItems={financeItems}
          domainId={domainId}
          displayCurrency={displayCurrency}
          defaultOccurredAt={defaultOccurredAt}
          status={summaryStatus}
          onRetry={() => void refetchSummary()}
          onOpenDetail={openItemDetail}
        />
      </div>

      {/* Subscriptions & Installments */}
      <section
        id="finance-commitments"
        aria-label="Các khoản cố định và trả góp"
        tabIndex={-1}
        className="grid gap-4 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 lg:grid-cols-2"
      >
        {/* Recurring Expenses (Subscriptions) */}
        <FinanceRecurringCard
          subscriptions={subscriptions}
          financeItems={financeItems}
          displayCurrency={displayCurrency}
          domainId={domainId}
          status={summaryStatus}
          onRetry={() => void refetchSummary()}
        />

        {/* Installments */}
        <FinanceInstallmentsCard
          installments={installments}
          financeItems={financeItems}
          domainId={domainId}
          displayCurrency={displayCurrency}
          defaultOccurredAt={defaultOccurredAt}
          status={summaryStatus}
          onRetry={() => void refetchSummary()}
          onOpenDetail={openItemDetail}
        />
      </section>

      {/* Monthly Transactions List */}
      <SectionCard
        title={
          summaryStatus === "ready"
            ? `Giao dịch tháng ${monthLabel} (${transactions.length})`
            : `Giao dịch tháng ${monthLabel}`
        }
        icon="Receipt"
      >
        {summaryStatus !== "ready" || transactions.length === 0 ? (
          <FinanceCommitmentListState
            state={summaryStatus}
            loadingLabel="Đang tải giao dịch..."
            errorLabel="Không thể tải danh sách giao dịch."
            emptyLabel={`Chưa có giao dịch nào trong tháng ${monthLabel}.`}
            onRetry={() => void refetchSummary()}
          />
        ) : (
          <div className="space-y-1.5">
            {transactions.map((tx) => {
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
                      {tx.note && (
                        <span className="truncate text-muted-foreground">· {tx.note}</span>
                      )}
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
    </div>
  );
}
