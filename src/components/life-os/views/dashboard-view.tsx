"use client";

import { useState } from "react";
import { useLifeOS } from "@/store/life-os";
import {
  useStats,
  useItems,
  useProjects,
  useReviews,
  useToggleHabit,
  useTodayKey,
  useHabitLogs,
  useTriggerAiProposal,
  useUpdateItem,
  useFinanceSummary,
} from "@/lib/hooks";
import { Icon } from "../icon";
import { CleanSlateCard } from "../clean-slate-card";
import { SectionCard, StatPill, EmptyState } from "../layout";
import { ItemCard } from "../item-card";
import { MoodCheckIn } from "../mood-check-in";
import { NextTaskCard } from "../next-task-card";
import { ObligationChips } from "../obligation-chip";
import { PendingActionsPanel } from "../pending-actions-panel";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { DOMAINS } from "@/lib/constants";
import { formatCurrency } from "@/lib/currency";
import { smartDate } from "@/lib/dates";
import { toStoredDateKey } from "@/lib/ai/timezone";
import { hasRealObligation } from "@/lib/validators";
import { getErrorMessage } from "@/lib/api";
import { notify } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import type { DashboardStatsDTO, HabitLogDTO, HabitToggleResponse, ItemDTO } from "@/types/life-os";

type HabitStat = DashboardStatsDTO["habitStats"][number];
type DomainCount = DashboardStatsDTO["byDomain"][number];

function DashboardHabitRow({
  habit,
  todayKey,
  onOpen,
}: {
  habit: HabitStat;
  todayKey: string;
  onOpen: () => void;
}) {
  const { data } = useHabitLogs(habit.id);
  const toggleHabit = useToggleHabit();

  const logs: HabitLogDTO[] = data?.logs || [];
  const doneToday = logs.some((l) => toStoredDateKey(l.date) === todayKey);

  function handleToggle(e: React.MouseEvent) {
    e.stopPropagation();
    toggleHabit.mutate(
      { id: habit.id },
      {
        onSuccess: (res: HabitToggleResponse) => {
          notify.success(res?.logged ? `Checked off: ${habit.title}` : `Unchecked: ${habit.title}`);
        },
        onError: () => notify.error("Could not update habit"),
      },
    );
  }

  return (
    <div className="rounded-xl border border-border/50 bg-background/40 p-2.5">
      <div className="mb-1.5 flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={handleToggle}
          disabled={toggleHabit.isPending}
          aria-label={doneToday ? `Uncheck ${habit.title}` : `Check off ${habit.title}`}
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-all",
            doneToday
              ? "border-emerald-500 bg-emerald-500 text-white shadow-xs"
              : "border-muted-foreground/40 hover:border-emerald-500/70 hover:bg-emerald-500/10",
          )}
        >
          {doneToday && <Icon name="Check" className="h-3 w-3" strokeWidth={3} />}
        </button>
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            "flex-1 truncate text-left font-medium transition-colors hover:text-emerald-600",
            doneToday && "text-muted-foreground",
          )}
        >
          {habit.title}
        </button>
        <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
          {habit.doneThisWeek}/7
        </span>
      </div>
      <div className="flex gap-1 pl-7">
        {Array.from({ length: 7 }).map((_, i) => (
          <div
            key={i}
            className="h-1.5 flex-1 rounded-full"
            style={{ background: i < habit.doneThisWeek ? "#10b981" : "var(--muted)" }}
          />
        ))}
      </div>
    </div>
  );
}

export function DashboardView() {
  const {
    setView,
    openItemDetail,
    openProject,
    openItemEditor,
    setQuickCaptureOpen,
    setAiDrawerOpen,
    currency,
    timezone,
  } = useLifeOS();

  const [replanOpen, setReplanOpen] = useState(false);

  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const endOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
    23,
    59,
    59,
    999,
  );
  const todayKey = useTodayKey(timezone);
  const currentMonth = format(today, "yyyy-MM");

  const { data: stats, isLoading } = useStats();
  const { data: todayData, isLoading: tasksLoading } = useItems({ type: "task", status: "active" });
  const { data: projData, isLoading: projectsLoading } = useProjects();
  const { data: reviewData, isLoading: reviewsLoading } = useReviews();
  const { data: financeSummary } = useFinanceSummary(currentMonth);

  const triggerProposal = useTriggerAiProposal();
  const updateItem = useUpdateItem();

  const greeting =
    today.getHours() < 12
      ? "Good morning"
      : today.getHours() < 18
        ? "Good afternoon"
        : "Good evening";

  const tasks = todayData?.items || [];
  const tasksToday = tasks.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    return d >= startOfToday && d <= endOfToday;
  });
  const needsReplan = tasks.filter(
    (t) => t.dueDate && new Date(t.dueDate) < startOfToday && t.status !== "done",
  );
  const pastRealObligations = needsReplan.filter((t) => hasRealObligation(t));
  const replanDisplayTasks = pastRealObligations.length > 0 ? pastRealObligations : needsReplan;
  const upcoming = tasks
    .filter((t) => t.dueDate && new Date(t.dueDate) > endOfToday)
    .sort((a, b) => new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime())
    .slice(0, 5);

  const projects = (projData?.projects || []).filter((p) => p.status === "active").slice(0, 4);
  const lastReview = reviewData?.reviews?.[0];
  const reviewAge = lastReview
    ? Math.floor((today.getTime() - new Date(lastReview.date).getTime()) / 86400000)
    : 999;

  // Finance monthly remaining budget (or net if no budgets configured)
  const totalBudgetLimit = (financeSummary?.budgets || []).reduce(
    (s, b) => s + (b.limitAmount || 0),
    0,
  );
  const totalBudgetRemaining = (financeSummary?.budgets || []).reduce(
    (s, b) => s + (b.remaining || 0),
    0,
  );
  const financeCur = financeSummary?.currency || currency;
  const fixedMonthly = financeSummary?.totals.fixedMonthly ?? 0;
  const baseFinancePulse =
    totalBudgetLimit > 0
      ? `${formatCurrency(totalBudgetRemaining, financeCur)} left`
      : financeSummary
        ? `${formatCurrency(financeSummary.totals.expense, financeCur)} spent`
        : "Monthly view";
  const financePulseText =
    financeSummary && fixedMonthly > 0
      ? `${baseFinancePulse} · ${formatCurrency(fixedMonthly, financeCur)} fixed/mo`
      : baseFinancePulse;

  function handleSnoozeTomorrow(task: ItemDTO) {
    const tomorrow = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + 1,
      9,
      0,
      0,
      0,
    );
    updateItem.mutate(
      {
        id: task.id,
        dueDate: tomorrow.toISOString(),
        rescheduleCount: (task.rescheduleCount || 0) + 1,
      },
      {
        onSuccess: () => notify.success("Đã dời sang ngày mai", task.title),
        onError: () => notify.error("Không thể dời lịch"),
      },
    );
  }

  function handleAiReflow() {
    triggerProposal.mutate(
      { type: "reflow_slipped" },
      {
        onSuccess: (res) => {
          notify.success(
            "AI đã tạo đề xuất xếp lại lịch",
            res.pendingActions?.length ? "Xem & duyệt ở bảng phía trên" : undefined,
          );
        },
        onError: (err) => notify.error(getErrorMessage(err, "Không thể gọi AI xếp lại lịch")),
      },
    );
  }

  if (isLoading || tasksLoading || projectsLoading || reviewsLoading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
        <div className="relative overflow-hidden rounded-3xl border border-border/60 bg-gradient-to-br from-emerald-500/10 via-teal-500/5 to-transparent p-6">
          <div className="space-y-2">
            <div className="skeleton h-4 w-28 rounded" />
            <div className="skeleton h-9 w-72 max-w-full rounded-lg" />
            <div className="skeleton h-4 w-44 rounded" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-card/40 px-3 py-2.5"
            >
              <div className="skeleton h-8 w-8 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-1.5">
                <div className="skeleton h-5 w-10 rounded" />
                <div className="skeleton h-2.5 w-16 rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Hero greeting */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-3xl border border-border/60 bg-gradient-to-br from-emerald-500/10 via-teal-500/5 to-transparent p-6"
      >
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
              {greeting}.
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">
              {tasksToday.length > 0
                ? `You have ${tasksToday.length} task${tasksToday.length > 1 ? "s" : ""} due today.`
                : "Your day is open. What matters most?"}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {today.toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
              {stats?.completedToday ? ` · ${stats.completedToday} completed today` : ""}
            </p>
          </div>

          <Button
            onClick={() => setAiDrawerOpen(true)}
            className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm hover:from-emerald-700 hover:to-teal-700"
          >
            <Icon name="Sparkles" className="h-4 w-4" />
            AI Trợ lý
          </Button>
        </div>
        <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-teal-500/10 blur-3xl" />
      </motion.div>

      {/* Clean Slate Offer / Preview / Undo */}
      <CleanSlateCard />

      {/* HITL Pending Actions Panel */}
      <PendingActionsPanel />

      {/* Calm Needs Re-planning Banner */}
      {needsReplan.length > 0 && (
        <div className="rounded-[10px] border border-border bg-muted px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {pastRealObligations.length > 0 ? (
              <>
                <p className="text-sm text-foreground">
                  Có {pastRealObligations.length} việc cần xử lý vì có hạn thật. Các việc khác có
                  thể cất lại.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setReplanOpen((v) => !v)}
                    aria-expanded={replanOpen}
                    className="gap-1.5 bg-background"
                  >
                    Xem {pastRealObligations.length} việc
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={triggerProposal.isPending}
                    onClick={handleAiReflow}
                    className="gap-1.5 bg-background"
                  >
                    <Icon
                      name={triggerProposal.isPending ? "Loader2" : "Sparkles"}
                      className={cn("h-3.5 w-3.5", triggerProposal.isPending && "animate-spin")}
                    />
                    AI tự xếp lại
                  </Button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setReplanOpen((v) => !v)}
                  className="flex items-center gap-2.5 text-left"
                  aria-expanded={replanOpen}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-background text-muted-foreground">
                    <Icon name="CalendarClock" className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      Có thể xếp lại
                      <Icon
                        name="ChevronDown"
                        className={cn(
                          "h-4 w-4 text-muted-foreground transition-transform",
                          replanOpen && "rotate-180",
                        )}
                      />
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Những việc này đang chờ ngày mới — dời nhẹ hoặc để AI đề xuất.
                    </p>
                  </div>
                </button>

                <Button
                  size="sm"
                  variant="outline"
                  disabled={triggerProposal.isPending}
                  onClick={handleAiReflow}
                  className="gap-1.5 bg-background"
                >
                  <Icon
                    name={triggerProposal.isPending ? "Loader2" : "Sparkles"}
                    className={cn("h-3.5 w-3.5", triggerProposal.isPending && "animate-spin")}
                  />
                  AI tự xếp lại
                </Button>
              </>
            )}
          </div>

          <AnimatePresence initial={false}>
            {replanOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-3 space-y-2 overflow-hidden border-t border-border/60 pt-3"
              >
                {replanDisplayTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => openItemDetail(task.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-medium">{task.title}</p>
                      {hasRealObligation(task) ? (
                        <ObligationChips
                          dueDate={task.dueDate}
                          hardDeadline={task.hardDeadline}
                          promisedTo={task.promisedTo}
                          className="mt-1"
                        />
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          {smartDate(task.dueDate)}
                          {task.durationMinutes ? ` · ${task.durationMinutes}m` : ""}
                        </p>
                      )}
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={updateItem.isPending}
                      onClick={() => handleSnoozeTomorrow(task)}
                      className="h-7 shrink-0 gap-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Icon name="ArrowRight" className="h-3 w-3" />
                      Tomorrow
                    </Button>
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* One main + one light task */}
      <NextTaskCard />

      {/* Stat pills */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <button onClick={() => setView("inbox")} className="text-left">
          <StatPill
            label="In inbox"
            value={stats?.inboxCount ?? "—"}
            color="#f59e0b"
            icon="Inbox"
          />
        </button>
        <button onClick={() => setView("agenda")} className="text-left">
          <StatPill
            label="Due today"
            value={stats?.tasksToday ?? "—"}
            color="#10b981"
            icon="CalendarClock"
          />
        </button>
        <button onClick={() => setView("projects")} className="text-left">
          <StatPill
            label="Active projects"
            value={stats?.activeProjects ?? "—"}
            color="#06b6d4"
            icon="FolderKanban"
          />
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Today's focus — main column */}
        <div className="space-y-6 lg:col-span-2">
          <SectionCard
            title="Today's focus"
            icon="Target"
            action={
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => setView("agenda")}>
                  <Icon name="CalendarRange" className="mr-1 h-3.5 w-3.5" /> Time Blocks
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openItemEditor({ type: "task" })}>
                  <Icon name="Plus" className="mr-1 h-3.5 w-3.5" /> Add task
                </Button>
              </div>
            }
          >
            {tasksToday.length === 0 && upcoming.length === 0 ? (
              <EmptyState
                icon="Coffee"
                title="Nothing scheduled today"
                description="A clear calendar is a gift. Capture a thought or ask AI Trợ lý to plan your day."
                action={{ label: "Quick Capture", onClick: () => setQuickCaptureOpen(true) }}
              />
            ) : (
              <div className="space-y-4">
                {tasksToday.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Today
                    </p>
                    <div className="space-y-2">
                      {tasksToday.map((t) => (
                        <ItemCard
                          key={t.id}
                          item={t}
                          showProject
                          onClick={() => openItemDetail(t.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {upcoming.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Coming up
                    </p>
                    <div className="space-y-2">
                      {upcoming.map((t) => (
                        <ItemCard
                          key={t.id}
                          item={t}
                          showProject
                          onClick={() => openItemDetail(t.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </SectionCard>

          {/* Active projects */}
          <SectionCard
            title="Active threads"
            icon="FolderKanban"
            action={
              <Button variant="ghost" size="sm" onClick={() => setView("projects")}>
                View all
              </Button>
            }
          >
            {projects.length === 0 ? (
              <EmptyState
                icon="FolderPlus"
                title="No active projects"
                description="Create a thread to unify related tasks, notes, and journal entries."
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {projects.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => openProject(p.id)}
                    className="group rounded-xl border border-border/60 p-4 text-left transition-all hover:border-border hover:shadow-sm"
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full" style={{ background: p.color }} />
                      <span className="flex-1 truncate text-sm font-semibold">{p.name}</span>
                      <Icon
                        name="ArrowUpRight"
                        className="h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                      />
                    </div>
                    <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                      {p.description || "No description"}
                    </p>
                    <div className="mt-3">
                      <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>
                          {p.taskDone}/{p.taskTotal || p.itemCount} done
                        </span>
                        <span>{p.progress}%</span>
                      </div>
                      <Progress value={p.progress} className="h-1.5" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </SectionCard>

          {/* Habits with 1-tap inline check-off */}
          {stats?.habitStats && stats.habitStats.length > 0 && (
            <SectionCard title="Habits this week" icon="Repeat">
              <div className="grid gap-2.5 sm:grid-cols-2">
                {stats.habitStats.slice(0, 6).map((h: HabitStat) => (
                  <DashboardHabitRow
                    key={h.id}
                    habit={h}
                    todayKey={todayKey}
                    onOpen={() => openItemDetail(h.id)}
                  />
                ))}
              </div>
            </SectionCard>
          )}
        </div>

        {/* Right sidebar — streamlined 4-Domain Pulse, Mood, Reflection */}
        <div className="space-y-4">
          {/* 4-Domain Pulse Strip */}
          <SectionCard title="4-Domain Pulse" icon="Compass">
            <div className="grid grid-cols-2 gap-2">
              {DOMAINS.map((d) => {
                const count =
                  stats?.byDomain?.find((b: DomainCount) => b.domain === d.key)?.count || 0;
                const isFinance = d.key === "finance";
                return (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setView(d.key)}
                    className="group rounded-xl border border-border/60 bg-background/50 p-2.5 text-left transition-all hover:border-border hover:bg-background"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                        style={{ background: `${d.color}1a`, color: d.color }}
                      >
                        <Icon name={d.icon} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate text-xs font-semibold">{d.short}</span>
                    </div>
                    <p
                      title={isFinance ? financePulseText : undefined}
                      className="mt-1.5 truncate text-[11px] font-medium tabular-nums text-muted-foreground"
                    >
                      {isFinance ? financePulseText : `${count} active items`}
                    </p>
                  </button>
                );
              })}
            </div>
          </SectionCard>

          {/* Mood check-in */}
          <MoodCheckIn />

          {/* Review prompt */}
          <SectionCard
            title="Reflection"
            icon="NotebookPen"
            className="bg-gradient-to-br from-violet-500/10 to-fuchsia-500/5"
          >
            {reviewAge > 1 ? (
              <div>
                <p className="text-sm">
                  {reviewAge > 7
                    ? "It's been a while since you reflected. Take a moment to close the loop on your week."
                    : `Your last ${lastReview?.type || "daily"} review was ${reviewAge} days ago.`}
                </p>
                <Button size="sm" className="mt-3" onClick={() => setView("reviews")}>
                  <Icon name="NotebookPen" className="mr-1 h-3.5 w-3.5" /> Start reflection
                </Button>
              </div>
            ) : (
              <div>
                <p className="text-sm">
                  You reflected {reviewAge === 0 ? "today" : "yesterday"}. Beautiful.
                </p>
                {lastReview?.wins && (
                  <p className="mt-2 rounded-lg bg-background/60 p-2 text-xs italic text-muted-foreground">
                    “{lastReview.wins}”
                  </p>
                )}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
