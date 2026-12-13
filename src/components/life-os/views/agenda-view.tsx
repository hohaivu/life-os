"use client";

import { useState, useMemo } from "react";
import {
  useCalendar,
  useItems,
  useTriggerAiProposal,
  useGoogleCalendarStatus,
  useSyncGoogleCalendar,
  useUpdateItem,
} from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";
import { Icon } from "../icon";
import { PageHeader, SectionCard } from "../layout";
import { PendingActionsPanel } from "../pending-actions-panel";
import { Button } from "@/components/ui/button";
import { ITEM_TYPE_MAP } from "@/lib/constants";
import { fmtDate, smartDate } from "@/lib/dates";
import { getErrorMessage } from "@/lib/api";
import { notify } from "@/lib/toast";
import type { ItemDTO } from "@/types/life-os";
import {
  startOfWeek,
  addDays,
  subDays,
  format,
  isSameDay,
  isToday,
  addWeeks,
  subWeeks,
} from "date-fns";
import { cn } from "@/lib/utils";

const START_HOUR = 7;
const END_HOUR = 22;
const TOTAL_HOURS = END_HOUR - START_HOUR;
const HOUR_HEIGHT = 48; // px per hour
const HOURS = Array.from({ length: TOTAL_HOURS }, (_, i) => START_HOUR + i);

function getBlockRange(item: ItemDTO): { start: Date; end: Date; durationMins: number } | null {
  const rawStart = item.timeBlockStart || item.scheduledAt;
  if (!rawStart) return null;
  const start = new Date(rawStart);
  if (Number.isNaN(start.getTime())) return null;

  let durationMins = Number(item.durationMinutes) || 0;
  let end: Date;
  if (item.timeBlockEnd) {
    const parsedEnd = new Date(item.timeBlockEnd);
    if (!Number.isNaN(parsedEnd.getTime()) && parsedEnd > start) {
      end = parsedEnd;
      if (!durationMins) {
        durationMins = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60000));
      }
      return { start, end, durationMins };
    }
  }
  if (!durationMins) durationMins = 30;
  end = new Date(start.getTime() + durationMins * 60000);
  return { start, end, durationMins };
}

export function AgendaView() {
  const { openItemDetail, agendaDate, setAiDrawerOpen } = useLifeOS();
  const [mode, setMode] = useState<"day" | "week">("week");
  const [cursorDate, setCursorDate] = useState<Date>(() => {
    const base = agendaDate ? new Date(agendaDate) : new Date();
    return Number.isNaN(base.getTime()) ? new Date() : base;
  });

  const weekStart = useMemo(() => startOfWeek(cursorDate, { weekStartsOn: 1 }), [cursorDate]);
  const rangeFrom = useMemo(
    () =>
      mode === "week"
        ? weekStart
        : new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate()),
    [mode, weekStart, cursorDate],
  );
  const rangeTo = useMemo(() => addDays(rangeFrom, mode === "week" ? 7 : 1), [rangeFrom, mode]);

  const { data: calendarData, isLoading: calLoading } = useCalendar({
    from: rangeFrom.toISOString(),
    to: rangeTo.toISOString(),
  });
  const { data: activeItemsData, isLoading: itemsLoading } = useItems({
    type: "task,event",
    status: "active,done",
  });
  const { data: googleStatus } = useGoogleCalendarStatus();
  const syncGoogle = useSyncGoogleCalendar();
  const triggerProposal = useTriggerAiProposal();
  const updateItem = useUpdateItem();

  const mergedItems = useMemo(() => {
    const map = new Map<string, ItemDTO>();
    for (const it of calendarData?.items || []) map.set(it.id, it);
    for (const it of activeItemsData?.items || []) map.set(it.id, it);
    return Array.from(map.values()).filter((it) => it.status !== "archived");
  }, [calendarData?.items, activeItemsData?.items]);

  const visibleDays = useMemo(() => {
    const count = mode === "week" ? 7 : 1;
    const base =
      mode === "week"
        ? weekStart
        : new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate());
    return Array.from({ length: count }, (_, i) => addDays(base, i));
  }, [mode, weekStart, cursorDate]);

  const { dayBlocks, dayAllDay } = useMemo(() => {
    const blocks: Record<
      string,
      Array<{
        item: ItemDTO;
        top: number;
        height: number;
        start: Date;
        end: Date;
        durationMins: number;
      }>
    > = {};
    const allDay: Record<string, ItemDTO[]> = {};

    for (const day of visibleDays) {
      const key = format(day, "yyyy-MM-dd");
      blocks[key] = [];
      allDay[key] = [];
    }

    for (const item of mergedItems) {
      const range = getBlockRange(item);
      if (range) {
        const key = format(range.start, "yyyy-MM-dd");
        if (blocks[key]) {
          const startMinutes = range.start.getHours() * 60 + range.start.getMinutes();
          const minBound = START_HOUR * 60;
          const maxBound = END_HOUR * 60;
          const clampedStart = Math.max(minBound, Math.min(maxBound - 15, startMinutes));
          const endMinutes = Math.min(maxBound, clampedStart + Math.max(20, range.durationMins));
          const top = ((clampedStart - minBound) / 60) * HOUR_HEIGHT;
          const height = Math.max(22, ((endMinutes - clampedStart) / 60) * HOUR_HEIGHT);
          blocks[key].push({
            item,
            top,
            height,
            start: range.start,
            end: range.end,
            durationMins: range.durationMins,
          });
        }
      } else {
        const rawDate = item.dueDate || item.startDate;
        if (rawDate) {
          const d = new Date(rawDate);
          if (!Number.isNaN(d.getTime())) {
            const key = format(d, "yyyy-MM-dd");
            if (allDay[key]) {
              allDay[key].push(item);
            }
          }
        }
      }
    }

    return { dayBlocks: blocks, dayAllDay: allDay };
  }, [mergedItems, visibleDays]);

  // Unscheduled or slipped active tasks for the side rail
  const unscheduledOrSlipped = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return (activeItemsData?.items || [])
      .filter((it) => {
        if (it.type !== "task" || it.status !== "active") return false;
        const hasBlock = Boolean(it.timeBlockStart || it.scheduledAt);
        const isSlipped = Boolean(it.dueDate && new Date(it.dueDate) < startOfToday);
        return !hasBlock || isSlipped;
      })
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }, [activeItemsData?.items]);

  function navigate(dir: -1 | 1) {
    setCursorDate((d) =>
      mode === "week"
        ? dir === 1
          ? addWeeks(d, 1)
          : subWeeks(d, 1)
        : dir === 1
          ? addDays(d, 1)
          : subDays(d, 1),
    );
  }

  function handlePlanDay() {
    triggerProposal.mutate(
      { type: "plan_day" },
      {
        onSuccess: (res) => {
          notify.success(
            "AI đã lên lịch gợi ý",
            res.pendingActions?.length
              ? "Duyệt đề xuất ở khung bên trên hoặc trong AI Trợ lý"
              : res.reply,
          );
          if (!res.pendingActions?.length) setAiDrawerOpen(true);
        },
        onError: (err) => notify.error(getErrorMessage(err, "Không thể lên lịch hôm nay")),
      },
    );
  }

  function handleReflowSlipped() {
    triggerProposal.mutate(
      { type: "reflow_slipped", slipReason: "low_energy" },
      {
        onSuccess: (res) => {
          notify.success(
            "AI đã đề xuất xếp lại ngày",
            res.pendingActions?.length ? "Duyệt đề xuất để áp dụng time-blocks mới" : res.reply,
          );
          if (!res.pendingActions?.length) setAiDrawerOpen(true);
        },
        onError: (err) => notify.error(getErrorMessage(err, "Không thể xếp lại ngày")),
      },
    );
  }

  function handleSyncGoogle() {
    syncGoogle.mutate(undefined, {
      onSuccess: (res) => {
        notify.success(
          "Đã đồng bộ Google Calendar",
          `Kéo về ${res.pulled} · Đẩy lên ${res.pushed}`,
        );
      },
      onError: (err) => notify.error(getErrorMessage(err, "Đồng bộ Google Calendar thất bại")),
    });
  }

  function handleSnoozeTomorrow(e: React.MouseEvent, task: ItemDTO) {
    e.stopPropagation();
    const now = new Date();
    const tomorrowStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      9,
      0,
      0,
      0,
    );
    const duration = Number(task.durationMinutes) || 30;
    const tomorrowEnd = new Date(tomorrowStart.getTime() + duration * 60000);
    updateItem.mutate(
      {
        id: task.id,
        dueDate: tomorrowStart.toISOString(),
        ...(task.timeBlockStart
          ? {
              timeBlockStart: tomorrowStart.toISOString(),
              timeBlockEnd: tomorrowEnd.toISOString(),
            }
          : {}),
        rescheduleCount: (task.rescheduleCount || 0) + 1,
      },
      {
        onSuccess: () => notify.success("Đã dời sang ngày mai", task.title),
        onError: () => notify.error("Không thể dời lịch"),
      },
    );
  }

  const isLoading = calLoading || itemsLoading;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Time Blocks & Agenda"
        subtitle="Khung giờ 07:00–22:00 với lịch Google Calendar và gợi ý xếp lịch AI."
        icon="CalendarRange"
        color="#06b6d4"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* AI & Sync quick actions */}
            <Button
              size="sm"
              variant="outline"
              disabled={triggerProposal.isPending}
              onClick={handlePlanDay}
              className="h-8 gap-1.5 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
            >
              <Icon name="Sparkles" className="h-3.5 w-3.5" />
              AI xếp lịch hôm nay
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={triggerProposal.isPending}
              onClick={handleReflowSlipped}
              className="h-8 gap-1.5 border-amber-500/40 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
            >
              <Icon name="RefreshCw" className="h-3.5 w-3.5" />
              Mệt — Xếp lại ngày
            </Button>
            {googleStatus?.connected && (
              <Button
                size="sm"
                variant="outline"
                disabled={syncGoogle.isPending}
                onClick={handleSyncGoogle}
                className="h-8 gap-1.5"
              >
                <Icon
                  name={syncGoogle.isPending ? "Loader2" : "CalendarSync"}
                  className={cn("h-3.5 w-3.5", syncGoogle.isPending && "animate-spin")}
                />
                Sync Google
              </Button>
            )}

            {/* Day / Week toggle */}
            <div className="flex rounded-lg border border-border/60 bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setMode("day")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  mode === "day"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Day
              </button>
              <button
                type="button"
                onClick={() => setMode("week")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  mode === "week"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Week
              </button>
            </div>

            {/* Date navigation */}
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => navigate(-1)}
                aria-label="Previous"
              >
                <Icon name="ChevronLeft" className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setCursorDate(new Date())}
              >
                Today
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => navigate(1)}
                aria-label="Next"
              >
                <Icon name="ChevronRight" className="h-4 w-4" />
              </Button>
            </div>
          </div>
        }
      />

      <PendingActionsPanel />

      {/* Range summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-gradient-to-r from-cyan-500/5 to-transparent px-4 py-3">
        <div>
          <p className="text-sm font-semibold">
            {mode === "week"
              ? `${format(weekStart, "MMM d")} – ${format(addDays(weekStart, 6), "MMM d, yyyy")}`
              : format(cursorDate, "EEEE, MMM d, yyyy")}
          </p>
          <p className="text-xs text-muted-foreground">
            {visibleDays.reduce((sum, d) => {
              const k = format(d, "yyyy-MM-dd");
              return sum + (dayBlocks[k]?.length || 0) + (dayAllDay[k]?.length || 0);
            }, 0)}{" "}
            scheduled items · {unscheduledOrSlipped.length} unscheduled / earlier
          </p>
        </div>

        <div className="flex gap-1.5 overflow-x-auto">
          {Array.from({ length: 7 }).map((_, i) => {
            const d = addDays(weekStart, i);
            const active = isSameDay(d, cursorDate);
            return (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setCursorDate(d);
                  if (mode === "week") setMode("day");
                }}
                className={cn(
                  "flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg text-xs transition-colors",
                  isToday(d)
                    ? "bg-primary text-primary-foreground"
                    : active && mode === "day"
                      ? "bg-cyan-500/20 text-cyan-700 dark:text-cyan-300"
                      : "bg-muted/50 hover:bg-muted",
                )}
              >
                <span className="text-[9px] uppercase">{format(d, "EEEEE")}</span>
                <span className="text-sm font-bold leading-none">{format(d, "d")}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main layout: Time-Block Grid + Unscheduled / earlier side rail */}
      <div className="grid gap-6 lg:grid-cols-[1fr_290px]">
        {/* Time-Block Grid (07:00 - 22:00) */}
        <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card/40">
          {isLoading ? (
            <div className="space-y-3 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton h-14 w-full rounded-xl bg-muted/40" />
              ))}
            </div>
          ) : (
            <div className={cn(mode === "week" ? "min-w-[780px]" : "min-w-0")}>
              {/* Day headers + All-day strip */}
              <div
                className="grid border-b border-border/60 bg-muted/20"
                style={{
                  gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                }}
              >
                <div className="border-r border-border/40 p-2 text-[10px] font-medium text-muted-foreground">
                  All-day
                </div>
                {visibleDays.map((day) => {
                  const key = format(day, "yyyy-MM-dd");
                  const dueItems = dayAllDay[key] || [];
                  return (
                    <div
                      key={key}
                      className={cn(
                        "border-r border-border/40 p-2 last:border-r-0",
                        isToday(day) && "bg-primary/5",
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase text-muted-foreground">
                          {format(day, "EEE")}
                        </span>
                        <span
                          className={cn(
                            "text-sm font-bold",
                            isToday(day) ? "text-primary" : "text-foreground",
                          )}
                        >
                          {format(day, "d")}
                        </span>
                      </div>
                      {dueItems.length > 0 && (
                        <div className="space-y-1">
                          {dueItems.slice(0, 3).map((item) => {
                            const m = ITEM_TYPE_MAP[item.type] || { color: "#71717a" };
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-1 rounded border-l-2 bg-background/80 px-1.5 py-0.5 text-[10px]"
                                style={{ borderColor: m.color }}
                              >
                                <button
                                  type="button"
                                  onClick={() => openItemDetail(item.id)}
                                  className={cn(
                                    "min-w-0 flex-1 truncate text-left font-medium",
                                    item.status === "done" && "line-through opacity-50",
                                  )}
                                >
                                  {item.title}
                                </button>
                                {item.type === "task" && item.status !== "done" && (
                                  <button
                                    type="button"
                                    title="Move to Tomorrow"
                                    onClick={(e) => handleSnoozeTomorrow(e, item)}
                                    className="shrink-0 rounded px-1 text-[9px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                  >
                                    Tmrw
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          {dueItems.length > 3 && (
                            <p className="text-[9px] text-muted-foreground">
                              +{dueItems.length - 3} more
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Hour grid body */}
              <div
                className="relative grid"
                style={{
                  gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                  height: TOTAL_HOURS * HOUR_HEIGHT,
                }}
              >
                {/* Left time labels */}
                <div className="relative border-r border-border/40 bg-muted/10">
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      className="flex items-start justify-end border-b border-border/30 pr-2 pt-1 text-[10px] tabular-nums text-muted-foreground"
                      style={{ height: HOUR_HEIGHT }}
                    >
                      {`${String(hour).padStart(2, "0")}:00`}
                    </div>
                  ))}
                </div>

                {/* Day columns with positioned time blocks */}
                {visibleDays.map((day) => {
                  const key = format(day, "yyyy-MM-dd");
                  const blocks = dayBlocks[key] || [];
                  return (
                    <div
                      key={key}
                      className={cn(
                        "relative border-r border-border/40 last:border-r-0",
                        isToday(day) && "bg-primary/[0.025]",
                      )}
                    >
                      {/* Hour slot lines */}
                      {HOURS.map((hour) => (
                        <div
                          key={hour}
                          className="border-b border-border/30"
                          style={{ height: HOUR_HEIGHT }}
                        />
                      ))}

                      {/* Positioned time blocks */}
                      {blocks.map(({ item, top, height, start, end, durationMins }) => {
                        const m = ITEM_TYPE_MAP[item.type] || { color: "#06b6d4" };
                        const isDone = item.status === "done";
                        const isGoogle = Boolean(item.externalEventId);
                        return (
                          <div
                            key={item.id}
                            onClick={() => openItemDetail(item.id)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") openItemDetail(item.id);
                            }}
                            style={{
                              top: `${top + 1}px`,
                              height: `${Math.max(20, height - 2)}px`,
                              borderColor: isGoogle ? "#0284c7" : m.color,
                              backgroundColor: isGoogle
                                ? "rgba(14, 165, 233, 0.12)"
                                : `${m.color}16`,
                            }}
                            className={cn(
                              "group absolute right-1 left-1 z-10 flex cursor-pointer flex-col justify-between overflow-hidden rounded-lg border-l-3 px-2 py-1 text-left transition-shadow hover:z-20 hover:shadow-md",
                              isDone && "opacity-55",
                            )}
                          >
                            <div className="flex items-start justify-between gap-1">
                              <p
                                className={cn(
                                  "truncate text-[11px] font-semibold leading-tight",
                                  isDone && "line-through",
                                )}
                              >
                                {item.title}
                              </p>
                              <div className="flex shrink-0 items-center gap-1">
                                {isGoogle && (
                                  <span
                                    title="Google Calendar"
                                    className="inline-flex items-center gap-0.5 rounded bg-sky-500/20 px-1 py-0.2 text-[9px] font-semibold text-sky-700 dark:text-sky-300"
                                  >
                                    <Icon name="Calendar" className="h-2.5 w-2.5" />
                                    GCal
                                  </span>
                                )}
                                {item.type === "task" && !isDone && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleSnoozeTomorrow(e, item)}
                                    className="hidden rounded bg-background/80 px-1 text-[9px] font-medium text-amber-700 hover:bg-amber-500/20 group-hover:inline-block dark:text-amber-300"
                                  >
                                    Tomorrow
                                  </button>
                                )}
                              </div>
                            </div>
                            {height >= 36 && (
                              <p className="text-[10px] tabular-nums text-muted-foreground">
                                {format(start, "HH:mm")} – {format(end, "HH:mm")} ({durationMins}m)
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Unscheduled / earlier Side Rail */}
        <SectionCard
          title={`Unscheduled / earlier (${unscheduledOrSlipped.length})`}
          icon="ListTodo"
          className="h-fit"
        >
          {unscheduledOrSlipped.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Tất cả công việc đang có khung giờ rõ ràng.
            </p>
          ) : (
            <div className="space-y-2">
              {unscheduledOrSlipped.slice(0, 15).map((task) => {
                const isSlipped = Boolean(task.dueDate && new Date(task.dueDate) < startOfToday);
                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-border/60 bg-background/60 p-2.5 transition-colors hover:border-border"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openItemDetail(task.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold">{task.title}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          {isSlipped && (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-muted-foreground">
                              {fmtDate(task.dueDate)}
                            </span>
                          )}
                          {!isSlipped && task.dueDate && <span>{smartDate(task.dueDate)}</span>}
                          {task.durationMinutes && <span>{task.durationMinutes}m</span>}
                        </div>
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={updateItem.isPending}
                        onClick={(e) => handleSnoozeTomorrow(e, task)}
                        className="h-7 shrink-0 px-2 text-[11px] text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                      >
                        Tomorrow
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
