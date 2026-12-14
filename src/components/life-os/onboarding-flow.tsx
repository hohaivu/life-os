"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SUPPORTED_TIMEZONES, isValidIanaTimezone } from "@/lib/ai/timezone";
import {
  applyHydratedPreferences,
  useAiCheck,
  useCreateItem,
  useNextTask,
  usePreferences,
  useSlackTest,
  useUpdatePreferences,
} from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useLifeOS } from "@/store/life-os";

const TITLES = [
  "Confirm your timezone",
  "Check AI connection",
  "Send a test to Slack",
  "Pick one 2-minute task",
];

export function OnboardingFlow() {
  const { data: prefs, isError } = usePreferences();
  const updatePrefs = useUpdatePreferences();
  const [closed, setClosed] = useState(false);
  const open = !!prefs && !isError && !prefs.onboardedAt && !closed;

  function finish() {
    if (closed) return;
    setClosed(true);
    updatePrefs.mutate({ onboardedAt: new Date().toISOString() });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && finish()}>
      <DialogContent showCloseButton={false} className="gap-6 p-6 sm:max-w-xl">
        {open && <OnboardingSteps currentTimezone={prefs.timezone} onFinish={finish} />}
      </DialogContent>
    </Dialog>
  );
}

function OnboardingSteps({
  currentTimezone,
  onFinish,
}: {
  currentTimezone: string;
  onFinish: () => void;
}) {
  const [step, setStep] = useState(0);
  const next = () => (step < TITLES.length - 1 ? setStep(step + 1) : onFinish());

  return (
    <>
      <header className="flex flex-col gap-6">
        <div className="flex items-center gap-3">
          <div className="flex flex-1 gap-1.5">
            {TITLES.map((t, i) => (
              <span
                key={t}
                className={cn("h-1 flex-1 rounded-full", i <= step ? "bg-foreground" : "bg-muted")}
              />
            ))}
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">{step + 1}/4</span>
          <button
            type="button"
            aria-label="Close onboarding"
            onClick={onFinish}
            className="rounded-sm p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <DialogTitle className="text-lg font-semibold">{TITLES[step]}</DialogTitle>
      </header>
      {step === 0 && <TimezoneStep currentTimezone={currentTimezone} onNext={next} />}
      {step === 1 && <AiStep onNext={next} />}
      {step === 2 && <SlackStep onNext={next} />}
      {step === 3 && <TaskStep onSkip={onFinish} onStarted={onFinish} />}
    </>
  );
}

function StatusBadge({
  state,
  children,
  title,
}: {
  state: "checking" | "ok" | "failed";
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      data-state={state}
      title={title}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-sm",
        state === "failed"
          ? "border-dashed text-muted-foreground"
          : "border-border bg-muted/50 text-foreground",
      )}
    >
      {state === "checking" ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <i
          className={cn(
            "h-2 w-2 rounded-full",
            state === "ok" ? "bg-foreground" : "border border-current",
          )}
        />
      )}
      {children}
    </span>
  );
}

function StepActions({ onSkip, primary }: { onSkip: () => void; primary?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="ghost" onClick={onSkip}>
        Skip step
      </Button>
      {primary}
    </div>
  );
}

function TimezoneStep({
  currentTimezone,
  onNext,
}: {
  currentTimezone: string;
  onNext: () => void;
}) {
  const updatePrefs = useUpdatePreferences();
  const queryClient = useQueryClient();
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const detected = browserTz && isValidIanaTimezone(browserTz) ? browserTz : null;
  const options = SUPPORTED_TIMEZONES.includes(currentTimezone)
    ? SUPPORTED_TIMEZONES
    : [currentTimezone, ...SUPPORTED_TIMEZONES];

  function save(timezone: string) {
    // mutateAsync, not mutate callbacks: this step unmounts on onNext() before the PATCH settles.
    updatePrefs
      .mutateAsync({ timezone })
      .then((updated) => applyHydratedPreferences(updated, queryClient))
      .catch(() => {});
    onNext();
  }

  return (
    <>
      <DialogDescription className="-mt-3">
        Reminders and reviews run on this timezone.
      </DialogDescription>
      {detected && (
        <div className="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Browser timezone</span>
            <span className="text-lg font-semibold">{detected}</span>
          </div>
          <Button size="lg" className="w-full sm:w-auto" onClick={() => save(detected)}>
            Use
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span className="text-sm">Different timezone</span>
        <Select value={detected ?? currentTimezone} onValueChange={save}>
          <SelectTrigger aria-label="Different timezone" className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {(detected && !options.includes(detected) ? [detected, ...options] : options).map(
              (tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Button variant="ghost" onClick={onNext}>
          Skip step
        </Button>
      </div>
    </>
  );
}

function AiStep({ onNext }: { onNext: () => void }) {
  const check = useAiCheck();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    check.mutate();
  }, [check]);

  const result = check.data;
  const failed = check.isError || (result && !result.ok);
  const reason = check.isError ? "Could not reach the server." : result?.reason;
  const disabled = !!reason && /disabled/i.test(reason);
  const noKey = !disabled && !!reason && /api key/i.test(reason);

  return (
    <>
      {failed ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <StatusBadge state="failed" title={reason}>
              {disabled ? "AI turned off" : noKey ? "No API key" : "Not connected"}
            </StatusBadge>
            <Button variant="outline" onClick={() => check.mutate()}>
              Retry
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {disabled
              ? "Turn on AI features in Settings, then retry."
              : noKey
                ? "Add a key in Settings › AI, then retry."
                : "Check your key and model in Settings › AI, then retry."}{" "}
            You can continue without AI.
          </p>
        </div>
      ) : (
        <div>
          {result?.ok ? (
            <StatusBadge state="ok">
              Connected · {result.provider} · {result.model}
            </StatusBadge>
          ) : (
            <StatusBadge state="checking">Checking your AI key…</StatusBadge>
          )}
        </div>
      )}
      <StepActions onSkip={onNext} primary={<Button onClick={onNext}>Continue</Button>} />
    </>
  );
}

function SlackStep({ onNext }: { onNext: () => void }) {
  const test = useSlackTest();
  const result = test.data;
  const failed = test.isError || (result && !result.ok);
  const missing = result
    ? [
        !result.hasBotToken && "SLACK_BOT_TOKEN",
        !result.hasAllowedUser && "SLACK_ALLOWED_USER_ID",
      ].filter((m): m is string => !!m)
    : [];

  return (
    <>
      {failed ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <StatusBadge state="failed">Not sent</StatusBadge>
            <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
              Retry
            </Button>
          </div>
          {!!missing.length && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Missing</span>
              {missing.map((m) => (
                <StatusBadge key={m} state="failed">
                  {m}
                </StatusBadge>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {missing.length
              ? "Set these in the server environment, then retry."
              : "Slack did not accept the message. Check the bot setup, then retry."}{" "}
            You can continue without Slack.
          </p>
        </div>
      ) : result?.ok ? (
        <div>
          <StatusBadge state="ok">Sent to Slack</StatusBadge>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Sends one message to your default Slack destination.
          </p>
          <div>
            <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
              {test.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Send test
            </Button>
          </div>
        </div>
      )}
      <StepActions onSkip={onNext} primary={<Button onClick={onNext}>Continue</Button>} />
    </>
  );
}

function TaskStep({ onSkip, onStarted }: { onSkip: () => void; onStarted: () => void }) {
  const { data } = useNextTask();
  const createItem = useCreateItem();
  const { switchFocusMode, setFocusTimer, setView } = useLifeOS();
  const suggestions = [
    data?.main && { ...data.main, kind: "Main" },
    data?.light && data.light.id !== data.main?.id && { ...data.light, kind: "Light" },
  ].filter((t) => !!t);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const selectedId = typed.trim() ? null : (picked ?? suggestions[0]?.id ?? null);

  async function start() {
    const title = typed.trim();
    setSaveFailed(false);
    let id = selectedId;
    if (title) {
      try {
        id = (await createItem.mutateAsync({ type: "task", title, durationMinutes: 2 })).id;
      } catch {
        setSaveFailed(true);
        return;
      }
    }
    if (!id) return;
    switchFocusMode("custom", 2);
    setFocusTimer({ selectedItemId: id, selectedItemType: "task", running: true });
    setView("focus");
    onStarted();
  }

  return (
    <>
      {data &&
        (suggestions.length ? (
          <div className="flex flex-col gap-2">
            {suggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={selectedId === s.id}
                onClick={() => {
                  setPicked(s.id);
                  setTyped("");
                }}
                className={cn(
                  "flex items-center gap-3 rounded-lg border px-4 py-3 text-left",
                  selectedId === s.id && "border-2 border-foreground px-[15px] py-[11px]",
                )}
              >
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  {s.kind}
                </span>
                <span className="flex-1 truncate">{s.title}</span>
                {selectedId === s.id && <Check className="h-4 w-4" />}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No suggestions yet. Type one below.</p>
        ))}
      <Input
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder="or type a 2-minute task"
        aria-label="Type a 2-minute task"
        className="h-10"
      />
      {saveFailed && (
        <p role="alert" className="text-sm text-destructive">
          Task not saved, so focus did not start. Try again.
        </p>
      )}
      <StepActions
        onSkip={onSkip}
        primary={
          <Button disabled={(!selectedId && !typed.trim()) || createItem.isPending} onClick={start}>
            Start 2-minute focus
          </Button>
        }
      />
    </>
  );
}
