"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLifeOS, VALID_VIEWS, type ViewKey } from "@/store/life-os";
import { DOMAINS, LEGACY_DOMAIN_REMAP } from "@/lib/constants";
import {
  applyHydratedPreferences,
  invalidateHabitDayQueries,
  qk,
  subscribeTodayKey,
  useItems,
  useToggleHabit,
} from "@/lib/hooks";
import { toUtcDateInput } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { QuickCapture } from "./quick-capture";
import { ItemEditor } from "./item-editor";
import { ItemDetailSheet } from "./item-detail-sheet";
import { CommandPalette } from "./command-palette";
import { ShortcutsHelp } from "./shortcuts-help";
import { NotificationManager } from "./notifications";
import { OnboardingFlow } from "./onboarding-flow";
import { AiAssistantDrawer } from "./ai-assistant-drawer";
import { AnimatePresence, motion } from "framer-motion";
import { DashboardView } from "./views/dashboard-view";
import { InboxView } from "./views/inbox-view";
import { CalendarView } from "./views/calendar-view";
import { ProjectsView } from "./views/projects-view";
import { ReviewsView } from "./views/reviews-view";
import { DomainView } from "./views/domain-view";
import { AllItemsView } from "./views/all-items-view";
import { FocusView, playFocusChime } from "./views/focus-view";
import { InsightsView } from "./views/insights-view";
import { GraphView } from "./views/graph-view";
import { AgendaView } from "./views/agenda-view";
import { SanctuaryView } from "./views/sanctuary-view";
import { JournalEditorView } from "./views/journal-editor-view";
import { SettingsView } from "./views/settings-view";
import { Icon } from "./icon";
import type { PreferencesDTO } from "@/types/life-os";
import { useEffect, useRef } from "react";

const DOMAIN_KEYS = new Set<string>(DOMAINS.map((d) => d.key));

interface UrlSyncState {
  view: ViewKey;
  itemDetailId: string | null;
  selectedProjectId: string | null;
  highlightActionId: string | null;
  agendaDate: string | null;
  financeMonth: string | null;
}

function parseUrlParams(search: string): UrlSyncState & { hadLegacyOrInvalidView: boolean } {
  const sp = new URLSearchParams(search);
  const rawView = sp.get("view");
  const selectedProjectId = sp.get("project") || null;
  const itemDetailId = sp.get("item") || null;
  const highlightActionId = sp.get("action") || null;
  const agendaDate = sp.get("date") || null;
  const financeMonth = sp.get("month") || null;

  let view: ViewKey = selectedProjectId ? "projects" : "dashboard";
  let hadLegacyOrInvalidView = false;

  if (rawView) {
    if (LEGACY_DOMAIN_REMAP[rawView]) {
      view = LEGACY_DOMAIN_REMAP[rawView];
      hadLegacyOrInvalidView = true;
    } else if (VALID_VIEWS.has(rawView as ViewKey)) {
      view = rawView as ViewKey;
    } else {
      hadLegacyOrInvalidView = true;
    }
  }

  return {
    view,
    itemDetailId,
    selectedProjectId,
    highlightActionId,
    agendaDate,
    financeMonth,
    hadLegacyOrInvalidView,
  };
}

function buildUrlFromState(state: UrlSyncState): string {
  const sp = new URLSearchParams(window.location.search);
  sp.delete("view");
  sp.delete("item");
  sp.delete("project");
  sp.delete("action");
  sp.delete("date");
  sp.delete("month");

  if (state.view !== "dashboard") sp.set("view", state.view);
  if (state.itemDetailId) sp.set("item", state.itemDetailId);
  if (state.selectedProjectId) sp.set("project", state.selectedProjectId);
  if (state.highlightActionId) sp.set("action", state.highlightActionId);
  if (state.agendaDate) sp.set("date", state.agendaDate);
  if (state.financeMonth) sp.set("month", state.financeMonth);

  const qs = sp.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
}

function snapshotUrlState(s: UrlSyncState): string {
  return JSON.stringify([
    s.view,
    s.itemDetailId,
    s.selectedProjectId,
    s.highlightActionId,
    s.agendaDate,
    s.financeMonth,
  ]);
}

export function Shell() {
  const {
    view,
    itemDetailId,
    selectedProjectId,
    highlightActionId,
    agendaDate,
    financeMonth,
    setQuickCaptureOpen,
    setCommandOpen,
    setView,
    syncFromUrl,
    timezone,
  } = useLifeOS();
  const queryClient = useQueryClient();

  const hydratedRef = useRef(false);
  const lastSyncedRef = useRef<string>("");
  const googleConnectedNotifiedRef = useRef(false);

  // Initial URL -> Zustand hydration + popstate listener
  useEffect(() => {
    function applyCurrentUrl() {
      const parsed = parseUrlParams(window.location.search);
      const nextState: UrlSyncState = {
        view: parsed.view,
        itemDetailId: parsed.itemDetailId,
        selectedProjectId: parsed.selectedProjectId,
        highlightActionId: parsed.highlightActionId,
        agendaDate: parsed.agendaDate,
        financeMonth: parsed.financeMonth,
      };
      lastSyncedRef.current = snapshotUrlState(nextState);
      syncFromUrl(nextState);
      if (parsed.hadLegacyOrInvalidView) {
        const cleanUrl = buildUrlFromState(nextState);
        window.history.replaceState(null, "", cleanUrl);
      }
    }

    applyCurrentUrl();
    hydratedRef.current = true;

    window.addEventListener("popstate", applyCurrentUrl);
    return () => window.removeEventListener("popstate", applyCurrentUrl);
  }, [syncFromUrl]);

  // Notify once if ?google=connected is present on load
  useEffect(() => {
    if (googleConnectedNotifiedRef.current) return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("google") === "connected") {
      googleConnectedNotifiedRef.current = true;
      notify.success("Google Calendar connected");
      sp.delete("google");
      const qs = sp.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  // Zustand -> URL pushState on navigation changes
  useEffect(() => {
    if (!hydratedRef.current) return;
    const currentState: UrlSyncState = {
      view,
      itemDetailId,
      selectedProjectId,
      highlightActionId,
      agendaDate,
      financeMonth,
    };
    const snap = snapshotUrlState(currentState);
    if (snap === lastSyncedRef.current) return;
    lastSyncedRef.current = snap;

    const nextUrl = buildUrlFromState(currentState);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.pushState(null, "", nextUrl);
    }
  }, [view, itemDetailId, selectedProjectId, highlightActionId, agendaDate, financeMonth]);

  // global hotkeys: "/" focuses search, "g + key" Vim-style navigation
  useEffect(() => {
    let gPressed = false;
    let gTimer: ReturnType<typeof setTimeout> | null = null;

    function handler(e: KeyboardEvent) {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea";
      if (inField) return;

      if (e.key === "/") {
        e.preventDefault();
        const input = document.querySelector<HTMLInputElement>(
          'input[placeholder="Search your brain…"]',
        );
        input?.focus();
        return;
      }

      // g + key navigation
      if (gPressed) {
        const map: Record<string, ViewKey> = {
          d: "dashboard",
          i: "inbox",
          c: "calendar",
          a: "agenda",
          f: "focus",
          p: "projects",
          g: "graph",
          r: "reviews",
          s: "insights",
          n: "sanctuary",
        };
        const target = map[e.key.toLowerCase()];
        if (target) {
          e.preventDefault();
          setView(target);
        }
        gPressed = false;
        if (gTimer) clearTimeout(gTimer);
        return;
      }

      if (e.key.toLowerCase() === "g" && !e.metaKey && !e.ctrlKey) {
        gPressed = true;
        if (gTimer) clearTimeout(gTimer);
        gTimer = setTimeout(() => {
          gPressed = false;
        }, 800);
        return;
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [setView]);

  // Run scheduler & hydrate currency and timezone preferences on mount
  useEffect(() => {
    fetch("/api/scheduler", { method: "POST" }).catch(() => {});
    fetch("/api/preferences")
      .then((r): Promise<PreferencesDTO | null> =>
        r.ok ? (r.json() as Promise<PreferencesDTO>) : Promise.resolve(null),
      )
      .then((d) => {
        if (d) {
          applyHydratedPreferences(d, queryClient);
        }
      })
      .catch(() => {});
  }, [queryClient]);

  // Refresh habit day indicators when local calendar day rolls over in the effective timezone
  useEffect(() => {
    return subscribeTodayKey(timezone, () => {
      invalidateHabitDayQueries(queryClient);
      void queryClient.invalidateQueries({ queryKey: qk.checkInToday });
    });
  }, [timezone, queryClient]);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
              >
                <ViewSwitcher view={view} />
              </motion.div>
            </AnimatePresence>
          </div>
          <Footer
            onQuickCapture={() => setQuickCaptureOpen(true)}
            onCommand={() => setCommandOpen(true)}
          />
        </main>
      </div>

      <FocusTimerRunner />
      <AiAssistantDrawer />
      <QuickCapture />
      <ItemEditor />
      <ItemDetailSheet />
      <CommandPalette />
      <ShortcutsHelp />
      <NotificationManager />
      <OnboardingFlow />
    </div>
  );
}

function FocusTimerRunner() {
  const { focusTimer, setFocusTimer, switchFocusMode } = useLifeOS();
  const { data: habitsData } = useItems({ type: "habit", status: "active" });
  const toggleHabit = useToggleHabit();

  // Hydrate today's focus stats & sound preference once
  useEffect(() => {
    if (focusTimer.hydrated) return;
    try {
      const today = toUtcDateInput(new Date());
      const stored = localStorage.getItem(`lifeos-focus-${today}`);
      const parsed = stored ? JSON.parse(stored) : {};
      const soundPref = localStorage.getItem("lifeos-focus-sound");
      setFocusTimer({
        completedSessions: parsed.sessions || 0,
        todayMinutes: parsed.minutes || 0,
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
        const newSessions = cur.completedSessions + 1;
        const newMinutes = cur.todayMinutes + elapsedMins;
        setFocusTimer({ completedSessions: newSessions, todayMinutes: newMinutes });
        try {
          const today = toUtcDateInput(new Date());
          localStorage.setItem(
            `lifeos-focus-${today}`,
            JSON.stringify({ sessions: newSessions, minutes: newMinutes }),
          );
        } catch {}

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

        setTimeout(() => switchFocusMode(newSessions % 4 === 0 ? "long" : "short"), 800);
      } else {
        notify.success("Break over — back to focus!", "You've got this.");
        setTimeout(() => switchFocusMode("focus"), 800);
      }
    }, 1000);

    return () => clearInterval(id);
  }, [focusTimer.running, habitsData?.items, setFocusTimer, switchFocusMode, toggleHabit]);

  return null;
}

function ViewSwitcher({ view }: { view: string }) {
  if (view === "dashboard") return <DashboardView />;
  if (view === "inbox") return <InboxView />;
  if (view === "calendar") return <CalendarView />;
  if (view === "agenda") return <AgendaView />;
  if (view === "focus") return <FocusView />;
  if (view === "projects") return <ProjectsView />;
  if (view === "graph") return <GraphView />;
  if (view === "sanctuary") return <SanctuaryView />;
  if (view === "journal") return <JournalEditorView />;
  if (view === "reviews") return <ReviewsView />;
  if (view === "insights") return <InsightsView />;
  if (view === "all") return <AllItemsView />;
  if (view === "settings") return <SettingsView />;
  if (DOMAIN_KEYS.has(view)) return <DomainView domainKey={view} />;
  return <DashboardView />;
}

function Footer({
  onQuickCapture,
  onCommand,
}: {
  onQuickCapture: () => void;
  onCommand: () => void;
}) {
  return (
    <footer className="mt-auto border-t border-border/60 bg-background/60 px-4 py-4 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 text-xs text-muted-foreground sm:flex-row">
        <div className="flex items-center gap-1.5">
          <Icon name="Brain" className="h-3.5 w-3.5 text-emerald-500" />
          <span className="font-medium">Life OS</span>
          <span className="text-muted-foreground/60">·</span>
          <span>Your digital brain, interconnected.</span>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={onCommand}
            className="hidden items-center gap-1 hover:text-foreground sm:inline-flex"
          >
            <kbd className="rounded border border-border bg-muted px-1">⌘P</kbd> command
          </button>
          <span className="hidden text-muted-foreground/60 sm:inline">·</span>
          <span className="hidden sm:inline">
            <kbd className="rounded border border-border bg-muted px-1">⌘K</kbd> capture
            <span className="mx-1">·</span>
            <kbd className="rounded border border-border bg-muted px-1">⌘P</kbd> command
            <span className="mx-1">·</span>
            <kbd className="rounded border border-border bg-muted px-1">?</kbd> help
          </span>
          <button
            onClick={onQuickCapture}
            className="inline-flex items-center gap-1 text-emerald-600 hover:underline dark:text-emerald-400"
          >
            <Icon name="Zap" className="h-3 w-3" /> Quick Capture
          </button>
        </div>
      </div>
    </footer>
  );
}
