import type { SystemCostDTO } from "@/types/life-os";
import { SectionCard } from "./layout";

const UPKEEP_ROWS = [
  { key: "check_in", label: "Check-in" },
  { key: "inbox", label: "Inbox triage" },
  { key: "proposals", label: "AI proposal review" },
  { key: "fix_data", label: "Fixing data" },
] as const;

const ENTRY_ROWS = [
  { key: "quick_capture", label: "Quick Capture" },
  { key: "item_editor", label: "New-item editor" },
] as const;

function days(n: number | null) {
  if (n === null) return "—";
  const rounded = Math.round(n * 10) / 10;
  return `${rounded} ${rounded === 1 ? "day" : "days"}`;
}

function KeyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <b
        className={`whitespace-nowrap font-medium tabular-nums ${value.startsWith("—") ? "text-muted-foreground" : ""}`}
      >
        {value}
      </b>
    </div>
  );
}

export function SystemCostCard({ data }: { data: SystemCostDTO }) {
  const { upkeep7d, abandonment30d, timeToResume } = data;
  const hasUpkeep = upkeep7d.totalMinutes > 0;
  const hasEntries = abandonment30d.started > 0;

  return (
    <SectionCard title="System cost">
      <div>
        <div className="mb-2.5 flex items-baseline justify-between">
          <span className="text-xs text-muted-foreground">Upkeep, last 7 days</span>
          <span
            className={`text-2xl font-semibold leading-tight tabular-nums ${hasUpkeep ? "" : "text-muted-foreground"}`}
          >
            {hasUpkeep ? upkeep7d.totalMinutes : "—"} min
          </span>
        </div>
        {UPKEEP_ROWS.map(({ key, label }) => {
          const minutes = upkeep7d.minutes[key];
          return (
            <div key={key} className="flex items-center gap-2.5 py-1.5 text-[13px] sm:gap-3">
              <span className="w-[120px] text-muted-foreground sm:w-[150px]">{label}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full bg-foreground/70"
                  style={{ width: hasUpkeep ? `${(minutes / upkeep7d.totalMinutes) * 100}%` : 0 }}
                />
              </span>
              <span
                className={`w-14 text-right font-medium tabular-nums ${hasUpkeep ? "" : "text-muted-foreground"}`}
              >
                {hasUpkeep ? `${minutes} min` : "—"}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-4 grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2 sm:gap-6">
        <div>
          <div className="mb-1.5 text-xs text-muted-foreground">Time to resume</div>
          <KeyValue label="Days since last active" value={days(timeToResume.daysSinceLastActive)} />
          <KeyValue label="Last gap after absence" value={days(timeToResume.lastResumeDays)} />
          <KeyValue
            label="Median comeback gap (90 days)"
            value={days(timeToResume.medianResumeDays)}
          />
        </div>
        <div className="border-t border-border/60 pt-4 sm:border-t-0 sm:pt-0">
          <div className="mb-1.5 flex items-baseline justify-between">
            <span className="text-xs text-muted-foreground">Entry abandonment, last 30 days</span>
            <span
              className={`text-2xl font-semibold leading-tight tabular-nums ${hasEntries ? "" : "text-muted-foreground"}`}
            >
              {abandonment30d.rate === null ? "—" : Math.round(abandonment30d.rate * 100)}%
            </span>
          </div>
          {ENTRY_ROWS.map(({ key, label }) => {
            const counts = abandonment30d.bySurface[key];
            return (
              <KeyValue
                key={key}
                label={label}
                value={hasEntries ? `${counts.abandoned} / ${counts.started}` : "— / —"}
              />
            );
          })}
          <div className="mt-1.5 text-xs text-muted-foreground">Abandoned / started</div>
        </div>
      </div>
    </SectionCard>
  );
}
