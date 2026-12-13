"use client";

import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { fmtDate, isPastCalendarDay } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type ObligationChipKind = "soft" | "real" | "promised" | "past";

const CHIP_STYLES: Record<ObligationChipKind, string> = {
  soft: "border-border bg-muted text-muted-foreground",
  real: "border-commit bg-background text-commit",
  promised: "border-border bg-background text-foreground",
  past: "border-dashed border-border bg-transparent text-muted-foreground",
};

interface ObligationChipProps {
  kind: ObligationChipKind;
  children: ReactNode;
  className?: string;
}

/**
 * Calm pill badge mapped onto `ui/Badge` for soft dates, real deadlines, promises, and past dates.
 * Never uses red, rose, amber, or orange for lateness.
 */
export function ObligationChip({ kind, children, className }: ObligationChipProps) {
  return (
    <Badge
      variant="outline"
      data-kind={kind}
      className={cn(
        "h-[22px] rounded-full px-2 text-xs font-medium leading-none whitespace-nowrap",
        CHIP_STYLES[kind],
        className,
      )}
    >
      {children}
    </Badge>
  );
}

export interface ObligationChipsProps {
  dueDate?: string | Date | null;
  hardDeadline?: boolean | null;
  promisedTo?: string | null;
  showSoftDate?: boolean;
  now?: Date;
  className?: string;
}

/**
 * Renders the canonical real-deadline, soft-date, and promised-to chips for an item.
 */
export function ObligationChips({
  dueDate,
  hardDeadline,
  promisedTo,
  showSoftDate = true,
  now,
  className,
}: ObligationChipsProps) {
  const dateText = fmtDate(dueDate, "dd/MM");
  const past = isPastCalendarDay(dueDate, now);
  const promiseName = promisedTo?.trim() || "";
  const isReal = Boolean(hardDeadline);

  const showDateChip = isReal || (Boolean(dateText) && showSoftDate);
  if (!showDateChip && !promiseName) return null;

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {isReal ? (
        <ObligationChip kind={past && dateText ? "past" : "real"}>
          {past && dateText
            ? `Đã qua hạn thật · ${dateText}`
            : dateText
              ? `Hạn thật · ${dateText}`
              : "Hạn thật"}
        </ObligationChip>
      ) : (
        dateText &&
        showSoftDate && (
          <ObligationChip kind={past ? "past" : "soft"}>Dự kiến {dateText}</ObligationChip>
        )
      )}
      {promiseName && <ObligationChip kind="promised">Hứa với {promiseName}</ObligationChip>}
    </div>
  );
}

/**
 * Computes the detail header eyebrow label matching approved Doop frame `W4 · 3b`.
 */
export function getObligationEyebrow(opts: {
  dueDate?: string | Date | null;
  hardDeadline?: boolean | null;
  promisedTo?: string | null;
  now?: Date;
}): string | null {
  const hasPromise = Boolean(opts.promisedTo?.trim());
  const hasReal = Boolean(opts.hardDeadline);
  const dateText = fmtDate(opts.dueDate, "dd/MM");
  const past = isPastCalendarDay(opts.dueDate, opts.now);

  if (hasReal && past && dateText) return "Chi tiết · Hạn thật đã qua";
  if (hasReal && hasPromise) return "Chi tiết · Hạn thật + hứa với người";
  if (hasReal) return "Chi tiết · Hạn thật";
  if (hasPromise) return "Chi tiết · Đã hứa";
  if (dateText) return "Chi tiết · Dự kiến";
  return null;
}
