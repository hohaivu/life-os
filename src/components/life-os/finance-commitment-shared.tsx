"use client";

import type { ComponentProps } from "react";
import { formatCurrency } from "@/lib/currency";
import { financeAmountInputConstraints } from "@/lib/finance-commitments";
import { cn } from "@/lib/utils";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "./icon";

export type FinanceQueryState = "loading" | "error" | "ready";

export function getFinanceQueryState(
  isLoading: boolean,
  isError: boolean,
  hasData: boolean,
): FinanceQueryState {
  if (isLoading && !hasData) return "loading";
  if (isError && !hasData) return "error";
  return "ready";
}

interface FinanceAmountInputProps extends Omit<
  ComponentProps<"input">,
  "type" | "step" | "inputMode"
> {
  currency: string;
  allowNegative?: boolean;
}

export function FinanceAmountInput({
  currency,
  min,
  allowNegative = false,
  ...props
}: FinanceAmountInputProps) {
  const { min: defaultMin, step, inputMode } = financeAmountInputConstraints(currency);
  const resolvedMin = min ?? (allowNegative ? undefined : defaultMin);
  return <Input type="number" min={resolvedMin} step={step} inputMode={inputMode} {...props} />;
}

export function FinanceCommitmentHeaderTotal({
  state,
  amount,
  currency,
}: {
  state: FinanceQueryState;
  amount: number;
  currency: "VND" | "USD";
}) {
  if (state === "loading") {
    return <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">—</span>;
  }
  if (state === "error") {
    return <span className="text-[11px] font-medium text-muted-foreground">Không khả dụng</span>;
  }
  return (
    <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
      {formatCurrency(amount, currency)}/tháng
    </span>
  );
}

export function FinanceCommitmentListState({
  state,
  loadingLabel,
  errorLabel,
  emptyLabel,
  onRetry,
}: {
  state: FinanceQueryState;
  loadingLabel: string;
  errorLabel: string;
  emptyLabel: string;
  onRetry?: () => void;
}) {
  if (state === "loading") {
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-1.5 py-6 text-xs text-muted-foreground"
      >
        <Icon name="Loader2" className="h-3.5 w-3.5 animate-spin" />
        {loadingLabel}
      </p>
    );
  }
  if (state === "error") {
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-2 py-6 text-center text-xs text-muted-foreground"
      >
        <p>{errorLabel}</p>
        {onRetry && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={onRetry}
          >
            Thử lại
          </Button>
        )}
      </div>
    );
  }
  return <p className="py-6 text-center text-xs text-muted-foreground">{emptyLabel}</p>;
}

export function FinanceKpiTile({
  label,
  state,
  value,
  valueClassName,
}: {
  label: string;
  state: FinanceQueryState;
  value: string;
  valueClassName: string;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/50 p-3">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1",
          state === "error"
            ? "text-sm font-medium text-muted-foreground"
            : cn("text-lg font-bold tabular-nums", valueClassName),
        )}
      >
        {state === "loading" ? "—" : state === "error" ? "Không khả dụng" : value}
      </p>
    </div>
  );
}

export function FinanceArchiveDialog({
  ariaLabel,
  triggerLabel,
  triggerClassName,
  disabled,
  title,
  description,
  onConfirm,
}: {
  ariaLabel: string;
  triggerLabel?: string;
  triggerClassName: string;
  disabled?: boolean;
  title: string;
  description: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          className={triggerClassName}
        >
          <Icon name="Archive" className="h-3 w-3" />
          {triggerLabel}
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Hủy</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Lưu trữ</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
