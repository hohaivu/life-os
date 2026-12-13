"use client";

import { useState } from "react";
import { formatCurrency } from "@/lib/currency";
import { formatSafeToSpendMessage } from "@/lib/finance-safe-to-spend";
import { useSafeToSpend } from "@/lib/hooks";
import type { SafeToSpendSettings } from "@/types/life-os";
import { getFinanceQueryState } from "./finance-commitment-shared";
import { FinanceSafeToSpendSetup, SafeToSpendActionButton } from "./finance-safe-to-spend-setup";
import { Icon } from "./icon";
import { SectionCard } from "./layout";

function SafeToSpendBreakdownRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="shrink-0 font-medium tabular-nums text-foreground">{value}</span>
    </div>
  );
}

const DEFAULT_SETTINGS: SafeToSpendSettings = {
  paydayDayOfMonth: null,
  essentialsPerDay: 0,
  minimumBuffer: 0,
};

export function focusFinanceCommitmentsRegion(
  doc: Pick<Document, "getElementById"> | null | undefined = typeof document !== "undefined"
    ? document
    : undefined,
): boolean {
  const target = doc?.getElementById("finance-commitments");
  if (!target) return false;
  target.scrollIntoView?.({ behavior: "smooth", block: "start" });
  target.focus?.({ preventScroll: true });
  return true;
}

export function FinanceSafeToSpendCard() {
  const { data, isLoading, isError, refetch } = useSafeToSpend();
  const [setupOpen, setSetupOpen] = useState(false);

  const queryState = getFinanceQueryState(isLoading, isError, Boolean(data));

  const editorCurrency = data?.currency === "USD" ? "USD" : "VND";
  const editorSettings = data?.settings ?? DEFAULT_SETTINGS;

  function handleReviewCommitments() {
    focusFinanceCommitmentsRegion();
  }

  return (
    <>
      <SectionCard
        ariaLabel="Chi tiêu linh hoạt"
        className="rounded-xl border-border bg-card p-4 backdrop-blur-none sm:p-6"
      >
        <p className="text-xs font-medium text-muted-foreground">Chi tiêu linh hoạt</p>

        {queryState === "loading" && (
          <p role="status" className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Icon name="Loader2" className="h-3.5 w-3.5 animate-spin" />
            Đang tải chi tiêu linh hoạt...
          </p>
        )}

        {queryState === "error" && (
          <div role="alert" className="mt-2 space-y-3">
            <p className="text-sm text-muted-foreground">
              Không thể tải thông tin chi tiêu linh hoạt.
            </p>
            <SafeToSpendActionButton tone="outline" onClick={() => void refetch()}>
              Thử lại
            </SafeToSpendActionButton>
          </div>
        )}

        {queryState === "ready" && data && (
          <>
            <p
              className={
                data.status === "needs_setup"
                  ? "mt-2 text-base font-semibold leading-normal text-foreground sm:text-lg sm:leading-[1.45]"
                  : "mt-2 text-lg font-semibold leading-[1.45] text-foreground sm:text-xl sm:leading-[1.4]"
              }
            >
              {formatSafeToSpendMessage(data)}
            </p>

            {data.status === "needs_setup" ? (
              <div className="mt-4">
                <SafeToSpendActionButton tone="primary" onClick={() => setSetupOpen(true)}>
                  Thiết lập
                </SafeToSpendActionButton>
              </div>
            ) : (
              <>
                <details className="group mt-4">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <span>Xem cách tính</span>
                    <Icon
                      name="ChevronDown"
                      className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="mt-2 border-t border-border">
                    <SafeToSpendBreakdownRow
                      label="Tiền hiện có (tài khoản + giao dịch từ lần cập nhật)"
                      value={formatCurrency(data.available.total, data.currency)}
                    />
                    <SafeToSpendBreakdownRow
                      label="Khoản cố định đến kỳ lương"
                      value={formatCurrency(data.commitments.total, data.currency)}
                    />
                    <SafeToSpendBreakdownRow
                      label={
                        data.daysUntilPayday !== null
                          ? `Chi thiết yếu (${formatCurrency(data.essentials.perDay, data.currency)} × ${data.daysUntilPayday} ngày)`
                          : "Chi thiết yếu"
                      }
                      value={formatCurrency(data.essentials.total, data.currency)}
                    />
                    <SafeToSpendBreakdownRow
                      label="Khoản đệm"
                      value={formatCurrency(data.minimumBuffer, data.currency)}
                    />
                  </div>
                </details>

                {data.status === "ok" ? (
                  <div className="mt-4">
                    <SafeToSpendActionButton tone="outline" onClick={() => setSetupOpen(true)}>
                      Cập nhật số dư
                    </SafeToSpendActionButton>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    <SafeToSpendActionButton tone="outline" onClick={handleReviewCommitments}>
                      Xem các khoản này
                    </SafeToSpendActionButton>
                    <SafeToSpendActionButton tone="ghost" onClick={() => setSetupOpen(true)}>
                      Cập nhật số dư
                    </SafeToSpendActionButton>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </SectionCard>

      <FinanceSafeToSpendSetup
        open={setupOpen}
        onOpenChange={setSetupOpen}
        currency={editorCurrency}
        settings={editorSettings}
      />
    </>
  );
}
