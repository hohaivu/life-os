"use client";

import { useCallback, useEffect, useRef } from "react";
import { ENTRY_SURFACES, MAX_UPKEEP_SPAN_MS, UPKEEP_SURFACES } from "@/lib/validators";
import type { UsageEventInput } from "@/lib/validators";

const SPAN_GAP_MS = 120_000;
// A one-tap check-in still costs a few seconds of reading and deciding, so every span gets 5 s.
const SPAN_FLOOR_MS = 5_000;

/** Fire and forget: metrics must never throw into, or wait inside, UI code. */
export function recordUsage(event: UsageEventInput): void {
  try {
    fetch("/api/usage-events", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    }).catch(() => {});
  } catch {
    // fetch itself can throw synchronously (e.g. keepalive body limits); metrics are best effort.
  }
}

/**
 * Times interaction spans on an upkeep surface. Attach the returned handler to the surface root
 * as `onPointerDownCapture` and `onKeyDownCapture`.
 */
export function useUpkeepSpan(surface: (typeof UPKEEP_SURFACES)[number], active = true) {
  const span = useRef<{ first: number; last: number } | null>(null);

  const flush = useCallback(() => {
    const s = span.current;
    if (!s) return;
    span.current = null;
    recordUsage({
      kind: "upkeep",
      surface,
      durationMs: Math.min(s.last - s.first + SPAN_FLOOR_MS, MAX_UPKEEP_SPAN_MS),
    });
  }, [surface]);

  useEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [active, flush]);

  return useCallback(() => {
    if (!active) return;
    const now = Date.now();
    if (span.current && now - span.current.last > SPAN_GAP_MS) flush();
    if (span.current) span.current.last = now;
    else span.current = { first: now, last: now };
  }, [active, flush]);
}

/**
 * Records at most one entry event per opening of an entry surface: `entry_saved` via the
 * returned callback, or `entry_abandoned` when it closes with a non-empty draft and no save.
 */
export function useEntryOutcome(
  surface: (typeof ENTRY_SURFACES)[number],
  open: boolean,
  draft: string,
) {
  const wasOpen = useRef(open);
  const saved = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) saved.current = false;
    if (!open && wasOpen.current && !saved.current && draft.trim()) {
      recordUsage({ kind: "entry_abandoned", surface });
    }
    wasOpen.current = open;
  }, [open, draft, surface]);

  return useCallback(() => {
    if (saved.current) return;
    saved.current = true;
    recordUsage({ kind: "entry_saved", surface });
  }, [surface]);
}
