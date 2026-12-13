"use client";

import { Button } from "@/components/ui/button";
import { dateKeyToStoredDate } from "@/lib/ai/timezone";
import { computeHabitMomentum, type HabitLevel } from "@/lib/habit-momentum";
import { useTodayKey, useToggleHabit } from "@/lib/hooks";
import { notify } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useLifeOS } from "@/store/life-os";
import type { HabitLogDTO } from "@/types/life-os";
import { Icon } from "./icon";

type Momentum = Array<HabitLevel | null>;

const DAY_MS = 86_400_000;
const WEEKDAY = new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "UTC" });
const DAY_MONTH = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
});
const LEVEL_TEXT: Record<HabitLevel | "none", string> = {
  normal: "bản đầy đủ",
  minimum: "bản tối thiểu",
  none: "chưa ghi",
};

function cellLabel(date: Date, level: HabitLevel | null, withDate: boolean) {
  const day = withDate ? `${WEEKDAY.format(date)} ${DAY_MONTH.format(date)}` : WEEKDAY.format(date);
  return `${day}: ${LEVEL_TEXT[level ?? "none"]}`;
}

function MomentumCell({
  level,
  label,
  dot,
  today,
}: {
  level: HabitLevel | null;
  label: string;
  dot?: boolean;
  today?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "block box-border border border-border bg-muted",
        dot ? "size-2 shrink-0 rounded-full" : "h-2.5 flex-1 rounded-[3px]",
        level === "normal" && "border-foreground bg-foreground",
        level === "minimum" && "border-[1.5px] border-dashed border-foreground bg-foreground/35",
        today && "outline-2 outline-offset-2 outline-ring",
      )}
    />
  );
}

/** Oldest-first cells ending at `todayKey`; `compact` renders dots, otherwise a bar. */
export function HabitMomentumBar({
  momentum,
  todayKey,
  compact,
  className,
}: {
  momentum: Momentum;
  todayKey: string;
  compact?: boolean;
  className?: string;
}) {
  const todayMs = dateKeyToStoredDate(todayKey).getTime();
  const last = momentum.length - 1;
  return (
    <span
      role="group"
      aria-label="7 ngày gần đây"
      className={cn("flex", compact ? "gap-2" : "gap-1", className)}
    >
      {momentum.map((level, i) => (
        <MomentumCell
          key={i}
          level={level}
          dot={compact}
          today={i === last}
          label={cellLabel(new Date(todayMs - (last - i) * DAY_MS), level, false)}
        />
      ))}
    </span>
  );
}

function useLevelToggle(itemId: string, title: string) {
  const toggle = useToggleHabit();
  const run = (level: HabitLevel) =>
    toggle.mutate(
      { id: itemId, level },
      {
        onSuccess: (res) =>
          notify.success(res?.logged ? `Đã ghi: ${title}` : `Đã bỏ ghi: ${title}`),
        onError: () => notify.error("Không cập nhật được thói quen"),
      },
    );
  return { run, pending: toggle.isPending };
}

/** Today's two actions: full version, and the minimum version only when `minLabel` is set. */
export function HabitLevelButtons({
  itemId,
  title,
  minLabel,
  todayLevel,
}: {
  itemId: string;
  title: string;
  minLabel?: string | null;
  todayLevel: HabitLevel | null;
}) {
  const { run, pending } = useLevelToggle(itemId, title);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="lg"
        className="min-h-11"
        variant={todayLevel === "normal" ? "default" : "outline"}
        aria-pressed={todayLevel === "normal"}
        disabled={pending}
        onClick={() => run("normal")}
      >
        Xong hôm nay
      </Button>
      {minLabel && (
        <Button
          size="lg"
          className="min-h-11"
          variant={todayLevel === "minimum" ? "default" : "outline"}
          aria-pressed={todayLevel === "minimum"}
          disabled={pending}
          onClick={() => run("minimum")}
        >
          Bản tối thiểu: {minLabel}
        </Button>
      )}
    </div>
  );
}

/** Dashboard habit row: check circle, title, 7-day bar, optional minimum button. */
export function HabitRow({
  habit,
  todayKey,
  onOpen,
}: {
  habit: { id: string; title: string; minLabel?: string | null; momentum7d: Momentum };
  todayKey: string;
  onOpen: () => void;
}) {
  const { run, pending } = useLevelToggle(habit.id, habit.title);
  const todayLevel = habit.momentum7d[habit.momentum7d.length - 1] ?? null;
  const normalDone = todayLevel === "normal";
  return (
    <div className="flex items-center gap-3 border-b border-border py-4 last:border-b-0">
      <button
        type="button"
        onClick={() => run("normal")}
        disabled={pending}
        aria-pressed={normalDone}
        aria-label={`Xong hôm nay: ${habit.title}`}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          normalDone
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground hover:bg-muted",
        )}
      >
        {normalDone && <Icon name="Check" className="h-4 w-4" strokeWidth={3} />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="truncate text-left text-base font-medium hover:underline"
        >
          {habit.title}
        </button>
        <HabitMomentumBar
          momentum={habit.momentum7d}
          todayKey={todayKey}
          className="w-[200px] max-w-full"
        />
      </div>
      {habit.minLabel && (
        <Button
          size="lg"
          className="min-h-11 shrink-0"
          variant={todayLevel === "minimum" ? "default" : "outline"}
          aria-pressed={todayLevel === "minimum"}
          disabled={pending}
          onClick={() => run("minimum")}
        >
          {todayLevel === "minimum" ? "Đã làm bản tối thiểu" : habit.minLabel}
        </Button>
      )}
    </div>
  );
}

/** Detail sheet section: 7-day bar, 5-week dot grid (minimum days lighter), today's actions. */
export function HabitDetailSection({
  itemId,
  title,
  logs,
  minLabel,
}: {
  itemId: string;
  title: string;
  logs: HabitLogDTO[];
  minLabel?: string | null;
}) {
  const { timezone } = useLifeOS();
  const todayKey = useTodayKey(timezone);
  const weeks = computeHabitMomentum(logs, todayKey, 35);
  const week = weeks.slice(-7);
  const todayMs = dateKeyToStoredDate(todayKey).getTime();
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border/50 bg-card/30 p-4">
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">7 ngày gần đây</span>
        <HabitMomentumBar momentum={week} todayKey={todayKey} className="w-80 max-w-full" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">5 tuần gần đây</span>
        <div role="group" aria-label="5 tuần gần đây" className="grid w-max grid-cols-7 gap-2">
          {weeks.map((level, i) => (
            <MomentumCell
              key={i}
              dot
              level={level}
              today={i === weeks.length - 1}
              label={cellLabel(new Date(todayMs - (weeks.length - 1 - i) * DAY_MS), level, true)}
            />
          ))}
        </div>
      </div>
      <HabitLevelButtons
        itemId={itemId}
        title={title}
        minLabel={minLabel}
        todayLevel={week[6] ?? null}
      />
    </div>
  );
}
