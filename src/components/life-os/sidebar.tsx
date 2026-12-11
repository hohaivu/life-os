"use client";

import { useLifeOS, type ViewKey } from "@/store/life-os";
import { useStats, useInbox } from "@/lib/hooks";
import { Icon } from "./icon";
import { DOMAINS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { motion, AnimatePresence } from "framer-motion";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useState, useSyncExternalStore } from "react";

const PRIMARY_NAV: readonly { key: ViewKey; name: string; icon: string }[] = [
  { key: "dashboard", name: "Today", icon: "LayoutDashboard" },
  { key: "inbox", name: "Inbox", icon: "Inbox" },
  { key: "agenda", name: "Time Blocks", icon: "CalendarRange" },
  { key: "projects", name: "Projects & Goals", icon: "FolderKanban" },
  { key: "reviews", name: "Reviews", icon: "NotebookPen" },
];

const MORE_NAV: readonly { key: ViewKey; name: string; icon: string }[] = [
  { key: "calendar", name: "Calendar", icon: "CalendarDays" },
  { key: "focus", name: "Focus", icon: "Brain" },
  { key: "insights", name: "Insights", icon: "TrendingUp" },
  { key: "graph", name: "Brain Graph", icon: "Network" },
  { key: "sanctuary", name: "Sanctuary", icon: "Leaf" },
  { key: "journal", name: "Journal", icon: "PenLine" },
  { key: "all", name: "All Items", icon: "Layers" },
];

const MORE_STORAGE_KEY = "lifeos-sidebar-more-open";
const MORE_PREF_EVENT = "lifeos-sidebar-more-pref";

function subscribeMorePref(cb: () => void) {
  window.addEventListener(MORE_PREF_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(MORE_PREF_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

function getMorePrefSnapshot(): boolean {
  try {
    return localStorage.getItem(MORE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { view, setView } = useLifeOS();
  const { data: stats } = useStats();
  const { data: inbox } = useInbox();
  const inboxCount = stats?.inboxCount ?? inbox?.items?.length ?? 0;

  const persistedMoreOpen = useSyncExternalStore(
    subscribeMorePref,
    getMorePrefSnapshot,
    () => false,
  );
  const isMoreActive = MORE_NAV.some((n) => n.key === view);
  const [collapsedView, setCollapsedView] = useState<ViewKey | null>(null);
  const moreOpen = persistedMoreOpen || (isMoreActive && collapsedView !== view);

  function toggleMore() {
    const next = !moreOpen;
    try {
      localStorage.setItem(MORE_STORAGE_KEY, String(next));
    } catch {}
    setCollapsedView(!next && isMoreActive ? view : null);
    window.dispatchEvent(new Event(MORE_PREF_EVENT));
  }

  function nav(key: ViewKey) {
    setView(key);
    onNavigate?.();
  }

  return (
    <>
      {/* Brand */}
      <div className="flex h-14 flex-shrink-0 items-center gap-2.5 border-b border-border/40 px-4">
        <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 shadow-sm">
          <Icon name="Brain" className="h-5 w-5 text-white" />
        </div>
        <div>
          <div className="text-sm font-semibold leading-none tracking-tight">Life OS</div>
          <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
            Digital Brain
          </div>
        </div>
      </div>

      {/* Scrollable nav */}
      <ScrollArea className="flex-1 px-3 py-3">
        {/* Primary Nav (always visible, 5 items) */}
        <div className="space-y-0.5">
          {PRIMARY_NAV.map((n) => {
            const active = view === n.key;
            const badge = n.key === "inbox" && inboxCount > 0 ? inboxCount : null;
            return (
              <button
                key={n.key}
                onClick={() => nav(n.key)}
                className={cn(
                  "group relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active"
                    className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-emerald-500"
                  />
                )}
                <Icon name={n.icon} className="h-4 w-4" />
                <span className="flex-1 text-left">{n.name}</span>
                {badge && (
                  <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-600">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Life Domains (always visible, 4 items) */}
        <div className="mt-4 mb-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          Life Domains
        </div>
        <div className="space-y-0.5">
          {DOMAINS.map((d) => {
            const active = view === d.key;
            const count = stats?.byDomain?.find((b) => b.domain === d.key)?.count;
            return (
              <button
                key={d.key}
                onClick={() => nav(d.key)}
                className={cn(
                  "group flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition-all",
                  active
                    ? "bg-sidebar-accent text-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                )}
              >
                <span
                  className="flex h-5 w-5 items-center justify-center rounded-md"
                  style={{ background: `${d.color}1a`, color: d.color }}
                >
                  <Icon name={d.icon} className="h-3 w-3" />
                </span>
                <span className="flex-1 text-left text-[13px] font-medium">{d.short}</span>
                {count ? (
                  <span className="text-[10px] text-muted-foreground/60">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Collapsible More section */}
        <div className="mt-4">
          <button
            type="button"
            onClick={toggleMore}
            aria-expanded={moreOpen}
            className="mb-1 flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 transition-colors hover:bg-sidebar-accent/40 hover:text-foreground"
          >
            <span>More</span>
            <Icon
              name="ChevronRight"
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-200",
                moreOpen && "rotate-90",
              )}
            />
          </button>
          <AnimatePresence initial={false}>
            {moreOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                className="space-y-0.5 overflow-hidden"
              >
                {MORE_NAV.map((n) => {
                  const active = view === n.key;
                  return (
                    <button
                      key={n.key}
                      onClick={() => nav(n.key)}
                      className={cn(
                        "group relative flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
                        active
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="nav-active"
                          className="absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-r-full bg-emerald-500"
                        />
                      )}
                      <Icon name={n.icon} className="h-4 w-4" />
                      <span className="flex-1 text-left text-[13px]">{n.name}</span>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </ScrollArea>

      {/* Footer — Settings + Sign out */}
      <div className="flex-shrink-0 border-t border-border/40 p-2">
        <button
          onClick={() => nav("settings")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs transition-colors",
            view === "settings"
              ? "bg-sidebar-accent text-foreground"
              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
          )}
        >
          <Icon name="Settings" className="h-3.5 w-3.5" />
          Settings
        </button>
        <button
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            window.location.href = "/login";
          }}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-500"
        >
          <Icon name="LogOut" className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </>
  );
}

export function Sidebar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  const closeMobile = () => setMobileOpen(false);

  return (
    <>
      {/* Desktop sidebar — fixed height, scrollable */}
      <aside className="hidden h-full w-60 flex-col border-r border-border/60 bg-sidebar/40 backdrop-blur-sm md:flex">
        <SidebarContent />
      </aside>

      {/* Mobile sidebar trigger — floating button */}
      <button
        onClick={() => setMobileOpen(true)}
        className="fixed left-3 top-3 z-40 flex h-10 w-10 items-center justify-center rounded-lg border border-border/60 bg-background/80 shadow-md backdrop-blur-md md:hidden"
        aria-label="Open menu"
      >
        <Icon name="Menu" className="h-5 w-5" />
      </button>

      {/* Mobile sidebar — drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Navigate between Life OS views and life domains.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full flex-col">
            <SidebarContent onNavigate={closeMobile} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
