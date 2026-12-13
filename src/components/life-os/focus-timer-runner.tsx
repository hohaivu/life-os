"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { qk, useFocusToday, useItems, useRecordFocusSession, useToggleHabit } from "@/lib/hooks";
import { notify } from "@/lib/toast";
import { useLifeOS } from "@/store/life-os";
import type { FocusTodayDTO } from "@/types/life-os";
import { playFocusChime } from "./views/focus-view";

export function FocusTimerRunner() {
  const { focusTimer, setFocusTimer, switchFocusMode } = useLifeOS();
  const { data: habitsData } = useItems({ type: "habit", status: "active" });
  const toggleHabit = useToggleHabit();
  const recordFocus = useRecordFocusSession();
  const queryClient = useQueryClient();
  // Keep today's totals observed so the long-break count survives leaving the Focus view
  useFocusToday();

  // Hydrate the per-device sound preference once
  useEffect(() => {
    if (focusTimer.hydrated) return;
    try {
      const soundPref = localStorage.getItem("lifeos-focus-sound");
      setFocusTimer({
        soundEnabled: soundPref !== null ? soundPref === "true" : true,
        hydrated: true,
      });
    } catch {
      setFocusTimer({ hydrated: true });
    }
  }, [focusTimer.hydrated, setFocusTimer]);

  // Global interval tick so Pomodoro survives view switches
  useEffect(() => {
    if (!focusTimer.running) return;
    const id = setInterval(() => {
      const cur = useLifeOS.getState().focusTimer;
      if (!cur.running) return;
      if (cur.remainingSeconds > 1) {
        setFocusTimer({ remainingSeconds: cur.remainingSeconds - 1 });
        return;
      }

      // Session complete
      setFocusTimer({ running: false, remainingSeconds: 0 });
      if (cur.soundEnabled) playFocusChime();

      if (cur.mode === "focus" || cur.mode === "custom") {
        const elapsedMins = Math.round(cur.durationSeconds / 60);
        // The server count includes other tabs and devices; the cache is only a fallback.
        const sessionsToday = recordFocus
          .mutateAsync({ itemId: cur.selectedItemId || null, durationMinutes: elapsedMins })
          .then(
            (totals) => totals.sessions,
            () => {
              notify.error(
                "Focus session not confirmed",
                "The timer finished, but the session may not be in Today's totals. Reconnect, then check Today's totals on Focus.",
              );
              // Re-read totals now, and again on reconnect, so Focus shows what the server has.
              void queryClient.invalidateQueries({ queryKey: qk.focusToday });
              return (queryClient.getQueryData<FocusTodayDTO>(qk.focusToday)?.sessions ?? 0) + 1;
            },
          );

        if (cur.selectedItemType === "habit" && cur.selectedItemId) {
          toggleHabit.mutate({ id: cur.selectedItemId });
          const habitName = (habitsData?.items || []).find(
            (h) => h.id === cur.selectedItemId,
          )?.title;
          notify.success(
            `Focus complete! ${elapsedMins} min`,
            habitName
              ? `${habitName} logged for today. Take a break!`
              : "Habit logged for today. Take a break!",
          );
        } else if (cur.selectedItemType === "task" && cur.selectedItemId) {
          notify.success(`Focus complete! ${elapsedMins} min`, "Great work. Take a short break.");
        } else {
          notify.success(`Focus complete! ${elapsedMins} min`, "Take a short break.");
        }

        const pause = new Promise((resolve) => setTimeout(resolve, 800));
        void Promise.all([sessionsToday, pause]).then(([n]) => {
          // Leave the timer alone if the owner moved on while the save was in flight.
          const now = useLifeOS.getState().focusTimer;
          if (now.mode !== cur.mode || now.running || now.remainingSeconds !== 0) return;
          switchFocusMode(n % 4 === 0 ? "long" : "short");
        });
      } else {
        notify.success("Break over — back to focus!", "You've got this.");
        setTimeout(() => switchFocusMode("focus"), 800);
      }
    }, 1000);

    return () => clearInterval(id);
  }, [
    focusTimer.running,
    habitsData?.items,
    queryClient,
    recordFocus,
    setFocusTimer,
    switchFocusMode,
    toggleHabit,
  ]);

  return null;
}
