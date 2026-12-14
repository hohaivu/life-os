"use client";

import { useLifeOS, FOCUS_PRESETS, type FocusMode } from "@/store/life-os";
import { useFocusToday, useItems } from "@/lib/hooks";
import { Icon } from "../icon";
import { PageHeader, SectionCard } from "../layout";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

// Play a pleasant chime using Web Audio API
export function playFocusChime() {
  try {
    const AudioCtx = window.AudioContext || (window as WindowWithWebkitAudio).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 — a pleasant major chord arpeggio
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = "sine";
      const start = ctx.currentTime + i * 0.15;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.3, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 1.5);
      osc.start(start);
      osc.stop(start + 1.5);
    });
  } catch {
    // Audio not available
  }
}

export function FocusView() {
  const { openItemEditor, focusTimer, setFocusTimer, switchFocusMode, resetFocusTimer } =
    useLifeOS();
  const { data: tasksData, isLoading: tasksLoading } = useItems({ type: "task", status: "active" });
  const { data: habitsData, isLoading: habitsLoading } = useItems({
    type: "habit",
    status: "active",
  });

  const tasks = (tasksData?.items || []).filter((t) => t.dueDate || t.priority >= 2).slice(0, 8);
  const habits = (habitsData?.items || []).slice(0, 6);

  const {
    mode,
    customMins,
    durationSeconds,
    remainingSeconds,
    running,
    selectedItemId,
    selectedItemType,
    soundEnabled,
  } = focusTimer;
  const focusToday = useFocusToday();
  // No server answer yet (loading or failed) is shown as "–", never as a confirmed zero.
  const totals = focusToday.data;
  const sessions = totals?.sessions ?? 0;

  function toggleSound() {
    const v = !soundEnabled;
    setFocusTimer({ soundEnabled: v });
    try {
      localStorage.setItem("lifeos-focus-sound", String(v));
    } catch {}
    if (v) playFocusChime();
  }

  function applyCustomMins(val: number) {
    const clamped = Math.max(1, Math.min(180, val));
    if (mode === "custom") {
      switchFocusMode("custom", clamped);
    } else {
      setFocusTimer({ customMins: clamped });
    }
  }

  function selectItem(id: string, type: "task" | "habit") {
    if (id === "none") {
      setFocusTimer({ selectedItemId: "", selectedItemType: "" });
    } else {
      setFocusTimer({ selectedItemId: id, selectedItemType: type });
    }
  }

  const totalSecs = Math.max(1, durationSeconds);
  const progress = ((totalSecs - remainingSeconds) / totalSecs) * 100;
  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  const preset = FOCUS_PRESETS[mode];
  const selectedItem =
    selectedItemType === "task"
      ? tasks.find((t) => t.id === selectedItemId)
      : selectedItemType === "habit"
        ? habits.find((h) => h.id === selectedItemId)
        : null;

  // ring math
  const R = 130;
  const C = 2 * Math.PI * R;
  const dash = C * (progress / 100);

  if (tasksLoading || habitsLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Focus & Deep Work"
          subtitle="Protect your attention. Run a pomodoro, connect it to a habit, and watch your practice grow."
          icon="Brain"
          color="#f59e0b"
        />

        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="rounded-2xl border border-border/60 bg-card/40 p-5">
            <div className="mb-6 flex justify-center gap-1 rounded-xl bg-muted p-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-8 w-20 skeleton rounded-lg bg-muted/60" />
              ))}
            </div>
            <div className="mx-auto flex h-[320px] w-[320px] items-center justify-center">
              <div className="h-40 w-40 skeleton rounded-full bg-muted/30" />
            </div>
            <div className="mt-6 flex items-center justify-center gap-3">
              <div className="h-12 w-32 skeleton rounded-lg bg-muted/40" />
              <div className="h-12 w-12 skeleton rounded-lg bg-muted/30" />
            </div>
          </div>

          <div className="space-y-6">
            <div className="rounded-2xl border border-border/60 bg-card/40 p-5">
              <div className="mb-3 h-5 w-16 skeleton rounded bg-muted/40" />
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-amber-500/10 p-4 text-center">
                  <div className="mx-auto h-8 w-8 skeleton rounded bg-muted/40" />
                  <div className="mx-auto mt-2 h-3 w-14 skeleton rounded bg-muted/30" />
                </div>
                <div className="rounded-xl bg-emerald-500/10 p-4 text-center">
                  <div className="mx-auto h-8 w-8 skeleton rounded bg-muted/40" />
                  <div className="mx-auto mt-2 h-3 w-14 skeleton rounded bg-muted/30" />
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-border/60 bg-card/40 p-5">
              <div className="mb-3 h-5 w-20 skeleton rounded bg-muted/40" />
              <div className="space-y-3">
                <div className="h-9 w-full skeleton rounded-lg bg-muted/30" />
                <div className="h-9 w-full skeleton rounded-lg bg-muted/30" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Focus & Deep Work"
        subtitle="Protect your attention. Run a pomodoro, connect it to a habit, and watch your practice grow."
        icon="Brain"
        color="#f59e0b"
        actions={
          <Button variant="outline" size="sm" onClick={toggleSound} className="gap-1.5">
            <Icon name={soundEnabled ? "Volume2" : "VolumeX"} className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{soundEnabled ? "Sound on" : "Sound off"}</span>
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Timer */}
        <SectionCard className="overflow-hidden">
          {/* mode tabs */}
          <div className="mb-6 flex flex-wrap justify-center gap-1 rounded-xl bg-muted p-1">
            {(Object.keys(FOCUS_PRESETS) as FocusMode[]).map((m) => (
              <button
                key={m}
                onClick={() => switchFocusMode(m)}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
                  mode === m
                    ? "bg-background shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                style={mode === m ? { color: FOCUS_PRESETS[m].color } : {}}
              >
                <Icon name={FOCUS_PRESETS[m].icon} className="h-3.5 w-3.5" />
                {FOCUS_PRESETS[m].label}
              </button>
            ))}
          </div>

          {/* Custom duration input */}
          {mode === "custom" && (
            <div className="mb-4 flex items-center justify-center gap-2">
              <Input
                type="number"
                min={1}
                max={180}
                value={customMins}
                onChange={(e) => applyCustomMins(Number(e.target.value) || 1)}
                className="h-9 w-20 text-center text-lg font-bold"
              />
              <span className="text-sm text-muted-foreground">minutes</span>
              {[10, 20, 30, 45, 60].map((m) => (
                <button
                  key={m}
                  onClick={() => applyCustomMins(m)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition-all",
                    customMins === m
                      ? "border-violet-500 bg-violet-500/10 text-violet-600"
                      : "border-border/60 text-muted-foreground hover:bg-muted",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {/* circular timer */}
          <div className="relative mx-auto flex h-[320px] w-[320px] items-center justify-center">
            <svg className="absolute inset-0 -rotate-90" viewBox="0 0 300 300">
              <circle cx="150" cy="150" r={R} fill="none" stroke="var(--muted)" strokeWidth="10" />
              <motion.circle
                cx="150"
                cy="150"
                r={R}
                fill="none"
                stroke={preset.color}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C - dash}
                animate={{ strokeDashoffset: C - dash }}
                transition={{ duration: 0.5, ease: "easeOut" }}
                style={{ filter: `drop-shadow(0 0 8px ${preset.color}66)` }}
              />
            </svg>
            <div className="z-10 flex flex-col items-center">
              <Icon name={preset.icon} className="mb-2 h-6 w-6" style={{ color: preset.color }} />
              <div className="font-mono text-6xl font-bold tabular-nums tracking-tight">
                {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
              </div>
              <div className="mt-1 text-xs uppercase tracking-wider text-muted-foreground">
                {running ? "in progress" : remainingSeconds === 0 ? "complete" : "ready"}
              </div>
              {selectedItem && (
                <div
                  className="mt-2 inline-flex max-w-[200px] items-center gap-1 text-[11px] font-medium"
                  style={{ color: preset.color }}
                >
                  <Icon
                    name={selectedItemType === "habit" ? "Leaf" : "Circle"}
                    className="h-3 w-3 shrink-0"
                  />
                  <span className="truncate">{selectedItem.title}</span>
                </div>
              )}
            </div>
          </div>

          {/* controls */}
          <div className="mt-6 flex items-center justify-center gap-3">
            <Button
              size="lg"
              onClick={() => setFocusTimer((s) => ({ running: !s.running }))}
              disabled={remainingSeconds === 0}
              className="h-12 gap-2 px-8 text-base"
              style={{ background: running ? "var(--destructive)" : preset.color, color: "white" }}
            >
              <Icon name={running ? "Pause" : "Play"} className="h-5 w-5" />
              {running ? "Pause" : remainingSeconds === 0 ? "Done" : "Start"}
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-12 w-12 p-0"
              onClick={resetFocusTimer}
              title="Reset"
            >
              <Icon name="RotateCcw" className="h-5 w-5" />
            </Button>
            <Button
              size="lg"
              variant="ghost"
              className="h-12 px-4"
              onClick={() => switchFocusMode(mode)}
              title="Skip"
            >
              <Icon name="SkipForward" className="h-5 w-5" />
            </Button>
          </div>
        </SectionCard>

        {/* Right column */}
        <div className="space-y-6">
          {/* Today's stats */}
          <SectionCard title="Today" icon="Flame">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-amber-500/10 p-4 text-center">
                <div className="text-3xl font-bold text-amber-500">{totals ? sessions : "–"}</div>
                <div className="mt-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                  sessions
                </div>
              </div>
              <div className="rounded-xl bg-emerald-500/10 p-4 text-center">
                <div className="text-3xl font-bold text-emerald-500">
                  {totals ? totals.minutes : "–"}
                </div>
                <div className="mt-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                  focus minutes
                </div>
              </div>
            </div>
            {sessions > 0 && (
              <div className="mt-3 flex justify-center gap-1.5">
                {Array.from({ length: Math.min(sessions, 8) }).map((_, i) => (
                  <motion.span
                    key={i}
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ delay: i * 0.05 }}
                    className="text-lg text-amber-500"
                  >
                    <Icon name="CircleDot" className="h-4 w-4" />
                  </motion.span>
                ))}
                {sessions > 8 && (
                  <span className="text-sm text-muted-foreground">+{sessions - 8}</span>
                )}
              </div>
            )}
            {focusToday.isError && (
              <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Couldn&apos;t load today&apos;s totals.</span>
                <Button size="sm" variant="outline" onClick={() => void focusToday.refetch()}>
                  Retry
                </Button>
              </div>
            )}
          </SectionCard>

          {/* Task / Habit selector */}
          <SectionCard title="Focus on" icon="Target">
            {tasks.length > 0 && (
              <div className="mb-3">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-500">
                  Tasks
                </p>
                <Select
                  value={selectedItemType === "task" ? selectedItemId : "none"}
                  onValueChange={(v) => selectItem(v, "task")}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Pick a task…" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <SelectItem value="none">No task</SelectItem>
                    {tasks.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        <span className="line-clamp-1">{t.title}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {habits.length > 0 && (
              <div className="mb-3">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-500">
                  Habits
                </p>
                <Select
                  value={selectedItemType === "habit" ? selectedItemId : "none"}
                  onValueChange={(v) => selectItem(v, "habit")}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Pick a habit…" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <SelectItem value="none">No habit</SelectItem>
                    {habits.map((h) => (
                      <SelectItem key={h.id} value={h.id}>
                        <span className="inline-flex items-center gap-1.5">
                          <Icon name="Leaf" className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          <span className="line-clamp-1">{h.title}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              className="w-full gap-1.5"
              onClick={() => openItemEditor({ type: "task" })}
            >
              <Icon name="Plus" className="h-3.5 w-3.5" /> New task
            </Button>
            <p className="mt-3 text-[11px] text-muted-foreground">
              {selectedItemType === "habit"
                ? "When the timer ends, this habit will be automatically logged for today."
                : "Pick a habit to auto-log it when the timer completes. Pick a task to anchor your focus."}
            </p>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
