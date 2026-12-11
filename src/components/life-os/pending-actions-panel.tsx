"use client";

import { useEffect, useRef } from "react";
import { useLifeOS } from "@/store/life-os";
import { usePendingActions, useResolvePendingAction, type PendingActionItem } from "@/lib/hooks";
import { Icon } from "./icon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/currency";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import type {
  CurrencyCode,
  PendingActionPayload,
  PendingActionPayloadEntry,
} from "@/types/life-os";
import { motion, AnimatePresence } from "framer-motion";

const ACTION_TYPE_LABELS: Record<string, { label: string; color: string; icon: string }> = {
  plan_day: { label: "Plan Day", color: "#06b6d4", icon: "CalendarRange" },
  reflow_slipped: { label: "Re-plan", color: "#f59e0b", icon: "RefreshCw" },
  decompose_goal: { label: "Goal Breakdown", color: "#a78bfa", icon: "GitBranch" },
  weekly_review: { label: "Weekly Review", color: "#8b5cf6", icon: "NotebookPen" },
  create_task: { label: "Create Task", color: "#10b981", icon: "CheckSquare" },
  create_tasks: { label: "Create Tasks", color: "#10b981", icon: "ListChecks" },
  schedule_blocks: { label: "Time Blocks", color: "#06b6d4", icon: "Clock" },
  log_finance: { label: "Finance Entry", color: "#10b981", icon: "Wallet" },
  create_budget: { label: "Monthly Budget", color: "#10b981", icon: "PieChart" },
  update_item: { label: "Update Item", color: "#3b82f6", icon: "Edit3" },
};

function formatTimeRange(
  start?: string | null,
  end?: string | null,
  durationMinutes?: number | null,
) {
  if (start && end) {
    return `${fmtDate(start, "HH:mm")} – ${fmtDate(end, "HH:mm")}`;
  }
  if (start) {
    return fmtDate(start, "MMM d, HH:mm");
  }
  if (durationMinutes) {
    return `${durationMinutes}m`;
  }
  return null;
}

interface PayloadPreviewProps {
  payload: PendingActionPayload | null | undefined;
  currency: CurrencyCode;
}

function PayloadPreview({ payload, currency }: PayloadPreviewProps) {
  if (!payload || typeof payload !== "object") return null;

  const listItems: Array<PendingActionPayloadEntry | string> =
    (Array.isArray(payload.blocks) && payload.blocks) ||
    (Array.isArray(payload.timeBlocks) && payload.timeBlocks) ||
    (Array.isArray(payload.schedule) && payload.schedule) ||
    (Array.isArray(payload.tasks) && payload.tasks) ||
    (Array.isArray(payload.items) && payload.items) ||
    (Array.isArray(payload.subtasks) && payload.subtasks) ||
    (Array.isArray(payload.updates) && payload.updates) ||
    [];

  const hasFinance =
    payload.amount != null || payload.limitAmount != null || payload.category != null;

  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-border/50 bg-background/60 p-2.5 text-xs">
      {payload.goalTitle && (
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Icon name="Target" className="h-3.5 w-3.5 text-violet-500" />
          <span>{payload.goalTitle}</span>
        </div>
      )}

      {payload.title && !listItems.length && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">{payload.title}</span>
          {(payload.timeBlockStart ||
            payload.scheduledAt ||
            payload.dueDate ||
            payload.durationMinutes) && (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {formatTimeRange(
                payload.timeBlockStart || payload.scheduledAt || payload.dueDate,
                payload.timeBlockEnd,
                payload.durationMinutes,
              )}
            </span>
          )}
        </div>
      )}

      {hasFinance && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {payload.kind && (
            <Badge variant="secondary" className="text-[10px] capitalize">
              {payload.kind}
            </Badge>
          )}
          {payload.category && (
            <span className="font-medium text-foreground">{payload.category}</span>
          )}
          {(payload.amount != null || payload.limitAmount != null) && (
            <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatCurrency(
                payload.amount ?? payload.limitAmount ?? 0,
                payload.currency || currency,
              )}
            </span>
          )}
          {payload.note && <span className="text-muted-foreground">· {payload.note}</span>}
          {payload.month && <span className="text-muted-foreground">({payload.month})</span>}
        </div>
      )}

      {listItems.length > 0 && (
        <div className="space-y-1">
          {listItems.slice(0, 6).map((entry, idx) => {
            const title =
              typeof entry === "string"
                ? entry
                : entry.title || entry.name || entry.summary || entry.itemId || `Item ${idx + 1}`;
            const timeText =
              typeof entry === "object"
                ? formatTimeRange(
                    entry.timeBlockStart ||
                      entry.start ||
                      entry.scheduledAt ||
                      entry.dueDate ||
                      entry.newDueDate,
                    entry.timeBlockEnd || entry.end,
                    entry.durationMinutes,
                  )
                : null;
            return (
              <div
                key={typeof entry === "string" ? idx : entry.id || entry.itemId || idx}
                className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
              >
                <span className="truncate font-medium text-foreground/90">{title}</span>
                {timeText && (
                  <span className="shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground">
                    {timeText}
                  </span>
                )}
              </div>
            );
          })}
          {listItems.length > 6 && (
            <p className="text-[10px] text-muted-foreground">+{listItems.length - 6} more items</p>
          )}
        </div>
      )}

      {payload.reason && (
        <p className="text-[11px] italic text-muted-foreground">{payload.reason}</p>
      )}
    </div>
  );
}

export function PendingActionCard({
  action,
  highlighted = false,
  compact = false,
  onResolved,
}: {
  action: PendingActionItem;
  highlighted?: boolean;
  compact?: boolean;
  onResolved?: () => void;
}) {
  const currency = useLifeOS((s) => s.currency);
  const resolve = useResolvePendingAction();
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlighted && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlighted]);

  const meta = ACTION_TYPE_LABELS[action.actionType] || {
    label: action.actionType.replace(/_/g, " "),
    color: "#6366f1",
    icon: "Sparkles",
  };

  async function handleResolve(decision: "approve" | "reject") {
    try {
      await resolve.mutateAsync({ id: action.id, decision });
      notify.success(decision === "approve" ? "Đã duyệt đề xuất" : "Đã từ chối đề xuất");
      onResolved?.();
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể xử lý đề xuất"));
    }
  }

  return (
    <motion.div
      ref={cardRef}
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      className={cn(
        "rounded-xl border bg-card/80 transition-all",
        compact ? "p-3" : "p-3.5",
        highlighted
          ? "border-emerald-500 ring-2 ring-emerald-500/30 shadow-md"
          : "border-border/60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
              style={{ background: `${meta.color}1a`, color: meta.color }}
            >
              <Icon name={meta.icon} className="h-3 w-3" />
              {meta.label}
            </span>
            {action.source && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                {action.source}
              </span>
            )}
          </div>
          <p className="text-sm font-medium leading-snug text-foreground">{action.summary}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={resolve.isPending}
            onClick={() => handleResolve("reject")}
            className="h-7 gap-1 px-2.5 text-xs text-muted-foreground hover:text-rose-500"
          >
            <Icon name="X" className="h-3 w-3" />
            Từ chối
          </Button>
          <Button
            size="sm"
            disabled={resolve.isPending}
            onClick={() => handleResolve("approve")}
            className="h-7 gap-1 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700"
          >
            {resolve.isPending ? (
              <Icon name="Loader2" className="h-3 w-3 animate-spin" />
            ) : (
              <Icon name="Check" className="h-3 w-3" />
            )}
            Duyệt
          </Button>
        </div>
      </div>

      <PayloadPreview payload={action.payload} currency={currency} />
    </motion.div>
  );
}

export function PendingActionsPanel() {
  const { highlightActionId, setHighlightActionId } = useLifeOS();
  const { data } = usePendingActions("pending");
  const actions = data?.actions || [];

  if (actions.length === 0) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-emerald-500/5 to-transparent p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Icon name="Sparkles" className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold">Đề xuất chờ duyệt ({actions.length})</h2>
            <p className="text-[11px] text-muted-foreground">
              Xem trước thay đổi từ AI và duyệt nhanh với 1 chạm.
            </p>
          </div>
        </div>
        {highlightActionId && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setHighlightActionId(null)}
          >
            Bỏ chọn
          </Button>
        )}
      </div>

      <div className="space-y-2.5">
        <AnimatePresence>
          {actions.map((action) => (
            <PendingActionCard
              key={action.id}
              action={action}
              highlighted={highlightActionId === action.id}
              onResolved={() => {
                if (highlightActionId === action.id) setHighlightActionId(null);
              }}
            />
          ))}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}
