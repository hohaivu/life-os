"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLifeOS } from "@/store/life-os";
import { useQuickCapture, useCreateItem, useDomains, useProjects } from "@/lib/hooks";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Icon } from "./icon";
import { ObligationChip } from "./obligation-chip";
import { ITEM_TYPE_MAP } from "@/lib/constants";
import { fromDateOnlyInput } from "@/lib/dates";
import { normalizeObligationFields } from "@/lib/validators";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useEntryOutcome } from "@/lib/usage";

const QUICK_TYPES = ["idea", "task", "note", "journal", "bookmark", "contact"] as const;
const emptySubscribe = () => () => {};

/** Detect macOS for displaying correct modifier symbols */
function useIsMac() {
  return useSyncExternalStore(
    emptySubscribe,
    () => navigator.platform?.toUpperCase().includes("MAC") ?? false,
    () => false,
  );
}

export function QuickCapture() {
  const { quickCaptureOpen, setQuickCaptureOpen, openItemEditor } = useLifeOS();
  const capture = useQuickCapture();
  const create = useCreateItem();
  const { data: domData } = useDomains();
  const { data: projData } = useProjects();

  const [text, setText] = useState("");
  const [type, setType] = useState<(typeof QUICK_TYPES)[number]>("idea");
  const [commitMode, setCommitMode] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [promisedTo, setPromisedTo] = useState("");
  const [hardDeadline, setHardDeadline] = useState(false);
  const [domainId, setDomainId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [wasOpen, setWasOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isMac = useIsMac();
  const markSaved = useEntryOutcome("quick_capture", quickCaptureOpen, text);

  const mod = isMac ? "⌘" : "Ctrl+";

  function resetForm() {
    setText("");
    setType("idea");
    setCommitMode(false);
    setDueDate("");
    setPromisedTo("");
    setHardDeadline(false);
    setDomainId("");
    setProjectId("");
  }

  // Reset form when opening (render-time state adjustment)
  if (quickCaptureOpen !== wasOpen) {
    setWasOpen(quickCaptureOpen);
    if (quickCaptureOpen) {
      resetForm();
    }
  }

  useEffect(() => {
    if (quickCaptureOpen) {
      const t = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(t);
    }
  }, [quickCaptureOpen]);

  // Global hotkey Cmd/Ctrl+K
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickCaptureOpen(true);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [setQuickCaptureOpen]);

  const domains = domData?.domains || [];
  const projects = projData?.projects || [];

  async function submitIdea() {
    const title = text.trim();
    if (!title || capture.isPending) return;
    try {
      await capture.mutateAsync({
        title,
        type,
        commitment: "idea",
        content: "",
        domainId: domainId || null,
        projectId: projectId || null,
      });
      markSaved();
      resetForm();
      notify.success("Đã lưu ý tưởng vào hộp thư");
    } catch (e) {
      notify.error(getErrorMessage(e, "Không thể lưu ý tưởng"));
    }
  }

  async function submitCommit() {
    const title = text.trim();
    if (!title || create.isPending) return;
    try {
      await create.mutateAsync({
        title,
        type: type === "idea" ? "task" : type,
        status: "active",
        ...normalizeObligationFields({
          commitment: "commit",
          hardDeadline,
          promisedTo,
        }),
        dueDate: fromDateOnlyInput(dueDate) ?? null,
        domainId: domainId || null,
        projectId: projectId || null,
      });
      markSaved();
      resetForm();
      notify.success("Đã lưu cam kết");
    } catch (e) {
      notify.error(getErrorMessage(e, "Không thể lưu cam kết"));
    }
  }

  return (
    <Dialog open={quickCaptureOpen} onOpenChange={setQuickCaptureOpen}>
      <DialogContent className="gap-0 p-6 sm:max-w-[592px]" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>Ghi nhanh</DialogTitle>
          <DialogDescription>Lưu ý tưởng nhanh hoặc cam kết thực hiện.</DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Ghi nhanh<span className="hidden sm:inline"> · {mod}K</span>
          </span>
          <DialogClose className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Icon name="X" className="h-4 w-4" />
            <span className="sr-only">Đóng</span>
          </DialogClose>
        </div>

        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !(e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (commitMode) {
                void submitCommit();
              } else {
                void submitIdea();
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (commitMode) {
                void submitCommit();
              } else {
                setCommitMode(true);
              }
            }
            if (e.altKey && !e.metaKey && !e.ctrlKey) {
              const codeMatch = /^Digit([1-6])$/.exec(e.code);
              const num = codeMatch ? parseInt(codeMatch[1], 10) : parseInt(e.key, 10);
              if (num >= 1 && num <= QUICK_TYPES.length) {
                e.preventDefault();
                setType(QUICK_TYPES[num - 1]);
              }
            }
          }}
          placeholder="Ghi một ý nghĩ… Nhấn Enter để lưu ý tưởng"
          rows={2}
          className="mt-3 w-full resize-none border-b border-border bg-transparent py-2.5 text-base leading-snug outline-none placeholder:text-muted-foreground/60"
        />

        {/* Compact type & context selectors */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {QUICK_TYPES.map((t) => {
            const m = ITEM_TYPE_MAP[t];
            const selected = type === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
                  selected
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {m.name}
              </button>
            );
          })}

          <select
            aria-label="Lĩnh vực"
            value={domainId}
            onChange={(e) => setDomainId(e.target.value)}
            className="ml-auto rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground"
          >
            <option value="">Không chọn lĩnh vực</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Dự án"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground"
          >
            <option value="">Không chọn dự án</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              // The draft moves to the editor, which counts the entry; this opening is not abandoned.
              setText("");
              setQuickCaptureOpen(false);
              openItemEditor({
                title: text,
                type: commitMode && type === "idea" ? "task" : type,
                commitment: commitMode ? "commit" : "idea",
                dueDate: commitMode ? (fromDateOnlyInput(dueDate) ?? null) : null,
                hardDeadline: commitMode ? hardDeadline : false,
                promisedTo: commitMode ? promisedTo.trim() || null : null,
              });
            }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Chi tiết hơn →
          </button>
        </div>

        {!commitMode ? (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <ObligationChip kind="soft">Ý tưởng</ObligationChip>
              <span className="text-sm text-muted-foreground">
                Không có hạn, không có lời hứa. Bạn có thể cam kết sau.
              </span>
            </div>

            <div className="mt-7 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCommitMode(true)}
                className="min-h-11"
              >
                Cam kết…
              </Button>
              <Button
                type="button"
                disabled={!text.trim() || capture.isPending}
                onClick={() => void submitIdea()}
                className="min-h-11"
              >
                {capture.isPending ? "Đang lưu…" : "Lưu ý tưởng · Enter"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-5 border-t border-dashed border-border pt-5">
              <p className="text-sm font-semibold text-commit">Cam kết · có ngày và người chờ</p>

              <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="qc-due-date">Ngày</Label>
                  <Input
                    id="qc-due-date"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="qc-promised-to">Hứa với</Label>
                  <Input
                    id="qc-promised-to"
                    value={promisedTo}
                    maxLength={120}
                    onChange={(e) => setPromisedTo(e.target.value)}
                    placeholder="Tên người chờ (tùy chọn)"
                  />
                </div>
              </div>

              <div className="mt-5 flex items-start gap-3">
                <Switch
                  id="qc-hard-deadline"
                  checked={hardDeadline}
                  onCheckedChange={setHardDeadline}
                  className="mt-0.5"
                />
                <div className="space-y-1">
                  <Label htmlFor="qc-hard-deadline" className="cursor-pointer">
                    Hạn thật
                  </Label>
                  <p className="text-sm leading-snug text-muted-foreground">
                    Trễ cũng không tự dời. Bạn duyệt trước khi đổi.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-7 flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCommitMode(false)}
                className="min-h-11 text-muted-foreground"
              >
                Quay lại ý tưởng
              </Button>
              <Button
                type="button"
                disabled={!text.trim() || create.isPending}
                onClick={() => void submitCommit()}
                className="min-h-11"
              >
                {create.isPending ? "Đang lưu…" : "Lưu cam kết"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
