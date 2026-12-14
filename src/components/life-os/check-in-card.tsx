"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { formatDateKeyInTimezone } from "@/lib/ai/timezone";
import { getErrorMessage } from "@/lib/api";
import { useRecordCheckIn, useTodayCheckIn } from "@/lib/hooks";
import { notify } from "@/lib/toast";
import { useUpkeepSpan } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { useLifeOS } from "@/store/life-os";
import { Button } from "@/components/ui/button";
import { Icon } from "./icon";

const VALENCE = [
  { value: -2, icon: "Frown", label: "Low", color: "#f43f5e" },
  { value: -1, icon: "Meh", label: "Meh", color: "#f59e0b" },
  { value: 0, icon: "Smile", label: "Okay", color: "#eab308" },
  { value: 1, icon: "SmilePlus", label: "Good", color: "#10b981" },
  { value: 2, icon: "Laugh", label: "Great", color: "#06b6d4" },
];

const ENERGY = [
  { value: 1, label: "Low", color: "#8b5cf6" },
  { value: 2, label: "Steady", color: "#06b6d4" },
  { value: 3, label: "Strong", color: "#10b981" },
];

export function CheckInCard() {
  const today = useTodayCheckIn();
  const record = useRecordCheckIn();
  const timezone = useLifeOS((s) => s.timezone);
  // The mood draft belongs to the local day it was picked on, so a card left open
  // past midnight never sends yesterday's mood with today's energy.
  const [draft, setDraft] = useState<{ day: string; valence: number } | null>(null);
  const dayKey = () => formatDateKeyInTimezone(new Date(), timezone);
  const valence = draft?.day === dayKey() ? draft.valence : null;
  const onInteract = useUpkeepSpan("check_in", today.data?.checkIn === null);

  // Never flash the form for a day that is already checked in.
  if (today.isPending) return null;

  // Only a successful answer can confirm there is no check-in yet today.
  if (!today.data) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/60 p-4 text-sm text-muted-foreground">
        <span>Couldn&apos;t load today&apos;s check-in.</span>
        <Button size="sm" variant="outline" onClick={() => void today.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const saving = record.isPending ? record.variables?.energy : null;
  const checkIn = today.data.checkIn;
  if (checkIn) {
    const mood = VALENCE.find((v) => v.value === checkIn.valence);
    const energy = ENERGY.find((e) => e.value === checkIn.energy);
    return (
      <div className="rounded-2xl border border-border/60 bg-gradient-to-br from-violet-500/10 to-fuchsia-500/5 p-4">
        <div className="flex items-center gap-3">
          <span
            className="flex h-10 w-10 items-center justify-center rounded-lg"
            style={{
              background: `${mood?.color ?? energy?.color}1a`,
              color: mood?.color ?? energy?.color,
            }}
          >
            <Icon name={mood?.icon ?? "Check"} className="h-5 w-5" />
          </span>
          <div className="flex-1">
            <p className="text-sm font-semibold">Checked in today</p>
            <p className="text-xs text-muted-foreground">
              Energy {energy?.label}
              {mood && ` · Mood ${mood.label}`}
            </p>
          </div>
        </div>
      </div>
    );
  }

  async function save(energy: number) {
    try {
      const mood = draft?.day === dayKey() ? draft.valence : null;
      await record.mutateAsync({ energy, valence: mood });
      notify.success("Check-in saved");
    } catch (err) {
      notify.error(getErrorMessage(err, "Could not save check-in"));
    }
  }

  return (
    <div
      className="rounded-2xl border border-border/60 bg-gradient-to-br from-violet-500/5 to-transparent p-4"
      onPointerDownCapture={onInteract}
      onKeyDownCapture={onInteract}
    >
      <div className="mb-3 flex items-center gap-2">
        <Icon name="Smile" className="h-4 w-4 text-violet-500" />
        <h3 className="text-sm font-semibold">How&apos;s your energy?</h3>
      </div>

      <div className="mb-3 flex justify-between gap-1">
        {VALENCE.map((m) => (
          <motion.button
            key={m.value}
            type="button"
            aria-label={`${m.label} mood`}
            aria-pressed={valence === m.value}
            whileHover={{ scale: 1.15 }}
            whileTap={{ scale: 0.9 }}
            onClick={() =>
              setDraft(valence === m.value ? null : { day: dayKey(), valence: m.value })
            }
            className={cn(
              "flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 transition-all",
              valence === m.value
                ? "bg-violet-500/15 ring-1 ring-violet-500/40"
                : "hover:bg-muted/50",
            )}
          >
            <Icon name={m.icon} className="h-5 w-5" />
            <span
              className={cn(
                "text-[9px]",
                valence === m.value ? "font-semibold text-violet-600" : "text-muted-foreground",
              )}
            >
              {m.label}
            </span>
          </motion.button>
        ))}
      </div>

      <div className="flex gap-1">
        {ENERGY.map((e) => (
          <motion.button
            key={e.value}
            type="button"
            aria-label={`Energy ${e.label}`}
            disabled={record.isPending}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => void save(e.value)}
            className={cn(
              "flex-1 rounded-md py-1.5 text-[10px] font-medium transition-all disabled:opacity-50",
              saving === e.value
                ? "text-white"
                : "bg-muted/50 text-muted-foreground hover:bg-muted",
            )}
            style={saving === e.value ? { background: e.color } : {}}
          >
            {e.label}
          </motion.button>
        ))}
      </div>
    </div>
  );
}
