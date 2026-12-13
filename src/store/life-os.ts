"use client";

import { create } from "zustand";
import type { ItemDTO } from "@/types/life-os";

export type ItemEditorSeed = Partial<ItemDTO> & { tagNames?: string[] };

export type ViewKey =
  | "dashboard"
  | "inbox"
  | "calendar"
  | "projects"
  | "reviews"
  | "all"
  | "focus"
  | "insights"
  | "graph"
  | "agenda"
  | "sanctuary"
  | "journal"
  | "settings"
  | "life"
  | "work"
  | "growth"
  | "finance";

export const VALID_VIEWS = new Set<ViewKey>([
  "dashboard",
  "inbox",
  "calendar",
  "projects",
  "reviews",
  "all",
  "focus",
  "insights",
  "graph",
  "agenda",
  "sanctuary",
  "journal",
  "settings",
  "life",
  "work",
  "growth",
  "finance",
]);

export type FocusMode = "focus" | "short" | "long" | "custom";

export const FOCUS_PRESETS: Record<
  FocusMode,
  { label: string; mins: number; color: string; icon: string }
> = {
  focus: { label: "Deep Focus", mins: 25, color: "#f59e0b", icon: "Brain" },
  short: { label: "Short Break", mins: 5, color: "#10b981", icon: "Coffee" },
  long: { label: "Long Break", mins: 15, color: "#06b6d4", icon: "Leaf" },
  custom: { label: "Custom", mins: 20, color: "#a78bfa", icon: "Timer" },
};

export interface FocusTimerState {
  mode: FocusMode;
  customMins: number;
  durationSeconds: number;
  remainingSeconds: number;
  running: boolean;
  selectedItemId: string;
  selectedItemType: "task" | "habit" | "";
  completedSessions: number;
  todayMinutes: number;
  soundEnabled: boolean;
  hydrated: boolean;
}

interface LifeOSState {
  view: ViewKey;
  selectedProjectId: string | null;
  quickCaptureOpen: boolean;
  itemDetailId: string | null;
  itemEditorOpen: boolean;
  itemEditorSeed: ItemEditorSeed | null;
  commandOpen: boolean;
  aiDrawerOpen: boolean;
  aiDrawerPrefill: string | null;
  calendarLayers: string[];
  calendarLayerMode: "type" | "domain";
  journalEditId: string | null;
  highlightActionId: string | null;
  agendaDate: string | null;
  financeMonth: string | null;
  currency: "VND" | "USD";
  timezone: string;
  focusTimer: FocusTimerState;

  setView: (v: ViewKey) => void;
  openProject: (id: string) => void;
  setQuickCaptureOpen: (v: boolean) => void;
  openItemDetail: (id: string) => void;
  closeItemDetail: () => void;
  openItemEditor: (seed?: ItemEditorSeed | null) => void;
  closeItemEditor: () => void;
  setCommandOpen: (v: boolean) => void;
  setAiDrawerOpen: (v: boolean) => void;
  openAiDrawerWithPrompt: (prompt: string) => void;
  clearAiDrawerPrefill: () => void;
  toggleAiDrawer: () => void;
  toggleLayer: (id: string) => void;
  setCalendarLayerMode: (m: "type" | "domain") => void;
  openJournalEditor: (id: string | null) => void;
  setHighlightActionId: (id: string | null) => void;
  setAgendaDate: (d: string | null) => void;
  setFinanceMonth: (m: string | null) => void;
  setCurrency: (c: "VND" | "USD") => void;
  setTimezone: (tz: string) => void;
  syncFromUrl: (
    patch: Partial<
      Pick<
        LifeOSState,
        | "view"
        | "itemDetailId"
        | "selectedProjectId"
        | "highlightActionId"
        | "agendaDate"
        | "financeMonth"
      >
    >,
  ) => void;
  setFocusTimer: (
    patch: Partial<FocusTimerState> | ((prev: FocusTimerState) => Partial<FocusTimerState>),
  ) => void;
  switchFocusMode: (m: FocusMode, customMinsOverride?: number) => void;
  resetFocusTimer: () => void;
}

export const useLifeOS = create<LifeOSState>((set) => ({
  view: "dashboard",
  selectedProjectId: null,
  quickCaptureOpen: false,
  itemDetailId: null,
  itemEditorOpen: false,
  itemEditorSeed: null,
  commandOpen: false,
  aiDrawerOpen: false,
  aiDrawerPrefill: null,
  calendarLayers: [],
  calendarLayerMode: "type",
  journalEditId: null,
  highlightActionId: null,
  agendaDate: null,
  financeMonth: null,
  currency: "VND",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  focusTimer: {
    mode: "focus",
    customMins: 20,
    durationSeconds: FOCUS_PRESETS.focus.mins * 60,
    remainingSeconds: FOCUS_PRESETS.focus.mins * 60,
    running: false,
    selectedItemId: "",
    selectedItemType: "",
    completedSessions: 0,
    todayMinutes: 0,
    soundEnabled: true,
    hydrated: false,
  },

  setView: (v) =>
    set({
      view: v,
      selectedProjectId: null,
      ...(v !== "agenda" ? { agendaDate: null } : {}),
      ...(v !== "finance" ? { financeMonth: null } : {}),
    }),
  openProject: (id) => set({ view: "projects", selectedProjectId: id }),
  setQuickCaptureOpen: (v) => set({ quickCaptureOpen: v }),
  openItemDetail: (id) => set({ itemDetailId: id }),
  closeItemDetail: () => set({ itemDetailId: null }),
  openItemEditor: (seed = null) => set({ itemEditorOpen: true, itemEditorSeed: seed }),
  closeItemEditor: () => set({ itemEditorOpen: false, itemEditorSeed: null }),
  setCommandOpen: (v) => set({ commandOpen: v }),
  setAiDrawerOpen: (v) =>
    set((s) => ({ aiDrawerOpen: v, aiDrawerPrefill: v ? s.aiDrawerPrefill : null })),
  openAiDrawerWithPrompt: (prompt) => set({ aiDrawerOpen: true, aiDrawerPrefill: prompt }),
  clearAiDrawerPrefill: () => set({ aiDrawerPrefill: null }),
  toggleAiDrawer: () =>
    set((s) => ({
      aiDrawerOpen: !s.aiDrawerOpen,
      aiDrawerPrefill: s.aiDrawerOpen ? null : s.aiDrawerPrefill,
    })),
  toggleLayer: (id) =>
    set((s) => ({
      calendarLayers: s.calendarLayers.includes(id)
        ? s.calendarLayers.filter((l) => l !== id)
        : [...s.calendarLayers, id],
    })),
  setCalendarLayerMode: (m) => set({ calendarLayerMode: m, calendarLayers: [] }),
  openJournalEditor: (id) => set({ view: "journal", journalEditId: id, itemDetailId: null }),
  setHighlightActionId: (id) => set({ highlightActionId: id }),
  setAgendaDate: (d) => set({ agendaDate: d }),
  setFinanceMonth: (m) => set({ financeMonth: m }),
  setCurrency: (c) => set({ currency: c }),
  setTimezone: (tz) => set({ timezone: tz }),
  syncFromUrl: (patch) => set((s) => ({ ...s, ...patch })),
  setFocusTimer: (patch) =>
    set((s) => ({
      focusTimer: {
        ...s.focusTimer,
        ...(typeof patch === "function" ? patch(s.focusTimer) : patch),
      },
    })),
  switchFocusMode: (m, customMinsOverride) =>
    set((s) => {
      const mins =
        m === "custom" ? (customMinsOverride ?? s.focusTimer.customMins) : FOCUS_PRESETS[m].mins;
      return {
        focusTimer: {
          ...s.focusTimer,
          mode: m,
          ...(customMinsOverride !== undefined ? { customMins: customMinsOverride } : {}),
          durationSeconds: mins * 60,
          remainingSeconds: mins * 60,
          running: false,
        },
      };
    }),
  resetFocusTimer: () =>
    set((s) => ({
      focusTimer: {
        ...s.focusTimer,
        running: false,
        remainingSeconds: s.focusTimer.durationSeconds,
      },
    })),
}));
