"use client";

import type { ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type ObligationChipKind = "soft" | "real" | "promised" | "past";

function parseDateValue(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const parsed = typeof value === "string" ? parseISO(value) : value;
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a date or ISO string as `dd/MM` (e.g. `20/12`), or `""` when missing/invalid.
 */
export function formatDayMonth(value: string | Date | null | undefined): string {
  const date = parseDateValue(value);
  return date ? format(date, "dd/MM") : "";
}

/**
 * Returns true when `value` falls strictly before the start of today in local time.
 */
export function isPastCalendarDay(
  value: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  const date = parseDateValue(value);
  if (!date) return false;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return date.getTime() < todayStart;
}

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
  const dateText = formatDayMonth(dueDate);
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
  const dateText = formatDayMonth(opts.dueDate);
  const past = isPastCalendarDay(opts.dueDate, opts.now);

  if (hasReal && past && dateText) return "Chi tiết · Hạn thật đã qua";
  if (hasReal && hasPromise) return "Chi tiết · Hạn thật + hứa với người";
  if (hasReal) return "Chi tiết · Hạn thật";
  if (hasPromise) return "Chi tiết · Đã hứa";
  if (dateText) return "Chi tiết · Dự kiến";
  return null;
}

export interface ObligationItemHeaderProps {
  title: ReactNode;
  eyebrow?: string | null;
  trailing?: ReactNode;
  dueDate?: string | Date | null;
  hardDeadline?: boolean | null;
  promisedTo?: string | null;
  showSoftDate?: boolean;
  now?: Date;
  className?: string;
}

/**
 * Shared item header block (eyebrow, title, trailing slot, and obligation chips) reused by
 * both `ItemCard` (3a) and `ItemDetailSheet` (3b).
 */
export function ObligationItemHeader({
  title,
  eyebrow,
  trailing,
  dueDate,
  hardDeadline,
  promisedTo,
  showSoftDate = true,
  now,
  className,
}: ObligationItemHeaderProps) {
  return (
    <div className={cn("min-w-0", className)}>
      {eyebrow && (
        <p className="mb-1.5 text-xs font-medium leading-none text-muted-foreground">{eyebrow}</p>
      )}
      <div className="flex items-start justify-between gap-2">
        {title}
        {trailing}
      </div>
      <ObligationChips
        dueDate={dueDate}
        hardDeadline={hardDeadline}
        promisedTo={promisedTo}
        showSoftDate={showSoftDate}
        now={now}
        className="mt-2.5"
      />
    </div>
  );
}
