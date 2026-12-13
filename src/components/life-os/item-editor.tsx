"use client";

import { type KeyboardEvent, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateItem, useUpdateItem, useProjects, useDomains, useTags } from "@/lib/hooks";
import {
  ITEM_TYPES,
  CORE_ITEM_TYPES,
  DOMAINS,
  PRIORITY_META,
  ENERGY_META,
  ITEM_TYPE_MAP,
  STATUS_META,
} from "@/lib/constants";
import { useLifeOS, type ItemEditorSeed } from "@/store/life-os";
import type {
  CommitmentState,
  CreateItemPayload,
  ItemMetadata,
  ItemStatus,
  ItemType,
} from "@/types/life-os";
import { Icon } from "./icon";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { toDateInput, fromDateInput, toDateOnlyInput, fromDateOnlyInput } from "@/lib/dates";
import { isCommitmentState, isCommittedState, normalizeObligationFields } from "@/lib/validators";
import { cn } from "@/lib/utils";

const DURATION_CHIPS = [15, 30, 45, 60, 90] as const;
const CORE_TYPE_SET = new Set<string>(CORE_ITEM_TYPES);
const CORE_TYPE_METAS = CORE_ITEM_TYPES.map((t) => ITEM_TYPE_MAP[t]).filter(Boolean);
const SECONDARY_TYPE_METAS = ITEM_TYPES.filter((t) => !CORE_TYPE_SET.has(t.type));

/** Form inputs keep raw string values for numeric metadata until save. */
type ItemEditorFormMetadata = { [K in keyof ItemMetadata]?: ItemMetadata[K] | string };

function toNumericField(v: number | string | undefined): number | undefined {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function sanitizeMetadata(
  raw: ItemEditorFormMetadata,
  overrides: Partial<ItemMetadata> = {},
): ItemMetadata {
  return {
    ...raw,
    target: toNumericField(raw.target),
    streak: toNumericField(raw.streak),
    consistency7d: toNumericField(raw.consistency7d),
    amount: toNumericField(raw.amount),
    current: toNumericField(raw.current),
    total: toNumericField(raw.total),
    months: toNumericField(raw.months),
    paidCount: toNumericField(raw.paidCount),
    rating: toNumericField(raw.rating),
    currentPage: toNumericField(raw.currentPage),
    totalPages: toNumericField(raw.totalPages),
    severity: toNumericField(raw.severity),
    mood: toNumericField(raw.mood),
    subscription:
      typeof raw.subscription === "string" ? raw.subscription === "true" : raw.subscription,
    ...overrides,
  };
}

const COMMITMENT_OPTIONS: ReadonlyArray<{ value: CommitmentState; label: string }> = [
  { value: "idea", label: "Ý tưởng" },
  { value: "want", label: "Muốn làm" },
  { value: "commit", label: "Cam kết" },
  { value: "scheduled", label: "Đã xếp lịch" },
];

interface ItemEditorFormState {
  id?: string;
  type: ItemType;
  title: string;
  content: string;
  status: ItemStatus;
  commitment: CommitmentState;
  hardDeadline: boolean;
  promisedTo: string;
  priority: number;
  energy: number;
  durationMinutes: number | null;
  domainId: string;
  projectId: string;
  dueDate: string;
  initialDueDateIso: string | null;
  scheduledAt: string;
  metadata: ItemEditorFormMetadata;
  tagNames: string[];
}

function isItemStatus(v: string | undefined): v is ItemStatus {
  return typeof v === "string" && v in STATUS_META;
}

function toItemType(v: string | undefined): ItemType {
  return (v ? ITEM_TYPE_MAP[v]?.type : undefined) ?? "task";
}

function toCommitmentState(v: string | undefined, itemType: ItemType): CommitmentState {
  return isCommitmentState(v) ? v : itemType === "idea" ? "idea" : "commit";
}

function buildFormState(seed: ItemEditorSeed | null): ItemEditorFormState {
  const s: ItemEditorSeed = seed ?? {};
  const itemType = toItemType(s.type);
  const commitment = toCommitmentState(s.commitment, itemType);
  const obligation = normalizeObligationFields({
    commitment,
    hardDeadline: Boolean(s.hardDeadline),
    promisedTo: s.promisedTo ?? null,
  });
  const tagNames = Array.isArray(s.tagNames)
    ? s.tagNames
    : Array.isArray(s.tags)
      ? s.tags.map((t) => t?.tag?.name).filter((n): n is string => Boolean(n))
      : [];
  return {
    id: s.id,
    type: itemType,
    title: s.title ?? "",
    content: s.content ?? "",
    status: isItemStatus(s.status) ? s.status : "active",
    commitment,
    hardDeadline: Boolean(obligation.hardDeadline),
    promisedTo: obligation.promisedTo ?? "",
    priority: s.priority ?? 0,
    energy: s.energy ?? 0,
    durationMinutes: s.durationMinutes ?? null,
    domainId: s.domainId ?? "",
    projectId: s.projectId ?? "",
    dueDate: toDateOnlyInput(s.dueDate),
    initialDueDateIso: s.dueDate ?? null,
    scheduledAt: s.scheduledAt ?? "",
    metadata: { ...s.metadata },
    tagNames,
  };
}

export function ItemEditor() {
  const { itemEditorOpen, itemEditorSeed, closeItemEditor, currency: storeCurrency } = useLifeOS();
  const create = useCreateItem();
  const update = useUpdateItem();
  const { data: projData } = useProjects();
  const { data: domData } = useDomains();
  const { data: tagData } = useTags();

  const projects = projData?.projects || [];
  const domains = domData?.domains || [];
  const tags = tagData?.tags || [];

  const [form, setForm] = useState<ItemEditorFormState>(() => buildFormState(null));
  const [tagInput, setTagInput] = useState("");
  const [showMoreTypes, setShowMoreTypes] = useState(false);
  const [lastKey, setLastKey] = useState("");
  const commitmentRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const key = itemEditorOpen
    ? `open:${itemEditorSeed?.id || "new"}:${itemEditorSeed?.type || ""}`
    : "closed";
  if (key !== lastKey) {
    setLastKey(key);
    if (itemEditorOpen) {
      const nextForm = buildFormState(itemEditorSeed);
      setForm(nextForm);
      setTagInput("");
      setShowMoreTypes(!CORE_TYPE_SET.has(nextForm.type));
    }
  }

  function set<K extends keyof ItemEditorFormState>(k: K, v: ItemEditorFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }
  function setMeta<K extends keyof ItemEditorFormMetadata>(k: K, v: ItemEditorFormMetadata[K]) {
    setForm((f) => ({ ...f, metadata: { ...f.metadata, [k]: v } }));
  }
  function addTag() {
    const t = tagInput.trim().toLowerCase();
    if (t && !form.tagNames.includes(t)) {
      set("tagNames", [...form.tagNames, t]);
    }
    setTagInput("");
  }

  function handleCommitmentKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = COMMITMENT_OPTIONS.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % count;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + count) % count;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    e.preventDefault();
    const nextOption = COMMITMENT_OPTIONS[nextIndex];
    if (!nextOption) return;
    set("commitment", nextOption.value);
    commitmentRadioRefs.current[nextIndex]?.focus();
  }

  async function save() {
    if (!form.title?.trim()) {
      notify.error("Title is required");
      return;
    }
    const obligation = normalizeObligationFields({
      commitment: form.commitment,
      hardDeadline: form.hardDeadline,
      promisedTo: form.promisedTo,
    });
    const trimmedDue = form.dueDate.trim();
    const unchangedDue =
      Boolean(form.initialDueDateIso) && trimmedDue === toDateOnlyInput(form.initialDueDateIso);
    const resolvedDueDate = trimmedDue
      ? unchangedDue
        ? form.initialDueDateIso
        : fromDateOnlyInput(trimmedDue)
      : form.id && form.initialDueDateIso
        ? null
        : undefined;

    const payload: CreateItemPayload = {
      type: form.type,
      title: form.title.trim(),
      content: form.content || undefined,
      status: form.status,
      ...obligation,
      priority: Number(form.priority) || 0,
      energy: Number(form.energy) || 0,
      durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : null,
      domainId: form.domainId || null,
      projectId: form.projectId || null,
      dueDate: resolvedDueDate,
      scheduledAt: fromDateInput(form.scheduledAt),
      tagNames: form.tagNames,
    };

    // type-specific metadata
    if (form.type === "finance") {
      const kind = form.metadata?.kind || "expense";
      const currency = form.metadata?.currency || storeCurrency || "VND";
      payload.metadata = sanitizeMetadata(form.metadata, {
        kind,
        currency,
        amount:
          form.metadata?.amount !== "" && form.metadata?.amount != null
            ? Number(form.metadata.amount)
            : 0,
        ...(kind === "goal"
          ? {
              current:
                form.metadata?.current !== "" && form.metadata?.current != null
                  ? Number(form.metadata.current)
                  : 0,
            }
          : {}),
      });
    } else if (form.type === "habit") {
      payload.metadata = sanitizeMetadata(form.metadata, {
        target: Number(form.metadata?.target) || 1,
      });
    } else if (form.type === "bookmark") {
      payload.metadata = sanitizeMetadata(form.metadata, {
        currentPage: form.metadata?.currentPage ? Number(form.metadata.currentPage) : undefined,
        totalPages: form.metadata?.totalPages ? Number(form.metadata.totalPages) : undefined,
        rating: Number(form.metadata?.rating) || 0,
      });
    } else if (form.type === "contact") {
      payload.metadata = sanitizeMetadata(form.metadata);
    } else if (form.type === "symptom") {
      payload.metadata = sanitizeMetadata(form.metadata, {
        severity: Number(form.metadata?.severity) || 1,
      });
    } else if (form.type === "medication") {
      payload.metadata = sanitizeMetadata(form.metadata);
    } else if (form.type === "affirmation" || form.type === "vision") {
      // no extra metadata
    } else if (Object.keys(form.metadata || {}).length) {
      payload.metadata = sanitizeMetadata(form.metadata);
    }

    try {
      if (form.id) {
        await update.mutateAsync({ id: form.id, ...payload });
        notify.success("Updated");
      } else {
        await create.mutateAsync(payload);
        notify.success("Created");
      }
      closeItemEditor();
    } catch (e) {
      notify.error(getErrorMessage(e, "Failed to save"));
    }
  }

  const typeMeta = ITEM_TYPE_MAP[form.type] || ITEM_TYPES[0];
  const isFinance = form.type === "finance";
  const isHabit = form.type === "habit";
  const isBookmark = form.type === "bookmark";
  const isContact = form.type === "contact";
  const isSymptom = form.type === "symptom";
  const isMedication = form.type === "medication";
  const isTaskOrEvent = form.type === "task" || form.type === "event";
  const isCommitted = isCommittedState(form.commitment);
  const financeCurrency = form.metadata?.currency || storeCurrency || "VND";

  const typeHints: Record<string, string> = {
    task: "What needs to be done?",
    note: "Capture a thought or reference",
    journal: "What's on your mind right now?",
    habit: "What do you want to do regularly?",
    event: "What's happening and when?",
    finance: "Track income, expense, or a savings goal",
    contact: "Someone in your life",
    idea: "A spark worth keeping",
    goal: "An outcome you're working toward",
    bookmark: "A book, article, or media to revisit",
    symptom: "Log how you're feeling physically",
    medication: "A supplement or prescription",
    affirmation: "A phrase to repeat to yourself",
    vision: "A picture of your future",
    milestone: "A significant checkpoint",
    routine: "A repeatable sequence",
    document: "An important file or record",
  };

  return (
    <Dialog open={itemEditorOpen} onOpenChange={(o) => !o && closeItemEditor()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[580px]">
        {/* ── Gradient header ── */}
        <div
          className="flex-shrink-0 px-6 pb-4 pt-5"
          style={{ background: `linear-gradient(135deg, ${typeMeta.color}18, transparent 80%)` }}
        >
          <DialogHeader className="space-y-0 p-0">
            <DialogTitle className="flex items-center gap-2.5 text-base font-semibold">
              <span
                className="flex h-9 w-9 items-center justify-center rounded-xl shadow-sm"
                style={{ background: `${typeMeta.color}22`, color: typeMeta.color }}
              >
                <Icon name={typeMeta.icon} className="h-4.5 w-4.5" />
              </span>
              {form.id ? "Edit item" : "New item"}
            </DialogTitle>
            <DialogDescription className="mt-1 pl-[46px] text-xs">
              {typeHints[form.type] || "Create or refine an item in your digital brain."}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* ── Scrollable body ── */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <div className="space-y-5">
            {/* Type selector — Core 5 + More types toggle */}
            <div>
              <SectionLabel icon="Tag">Type</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {CORE_TYPE_METAS.map((t) => {
                  const on = form.type === t.type;
                  return (
                    <button
                      key={t.type}
                      type="button"
                      onClick={() => set("type", t.type)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all",
                        on
                          ? "border-transparent text-white shadow-sm"
                          : "border-border/60 text-muted-foreground hover:bg-muted/50",
                      )}
                      style={on ? { background: t.color } : {}}
                    >
                      <Icon name={t.icon} className="h-3 w-3" />
                      {t.name}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setShowMoreTypes((v) => !v)}
                  aria-expanded={showMoreTypes}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-border/80 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                >
                  {showMoreTypes ? "Less types ▾" : "More types ▸"}
                </button>
              </div>
              {showMoreTypes && (
                <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/40 pt-2">
                  {SECONDARY_TYPE_METAS.map((t) => {
                    const on = form.type === t.type;
                    return (
                      <button
                        key={t.type}
                        type="button"
                        onClick={() => set("type", t.type)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all",
                          on
                            ? "border-transparent text-white shadow-sm"
                            : "border-border/60 text-muted-foreground hover:bg-muted/50",
                        )}
                        style={on ? { background: t.color } : {}}
                      >
                        <Icon name={t.icon} className="h-3 w-3" />
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Title */}
            <div>
              <SectionLabel icon="Type">Title</SectionLabel>
              <Input
                autoFocus
                value={form.title}
                onChange={(e) => set("title", e.target.value)}
                placeholder={typeHints[form.type] || "What's on your mind?"}
                className="h-10 text-base"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
                }}
              />
            </div>

            {/* Section: Organization */}
            <div>
              <SectionLabel icon="FolderTree">Organization</SectionLabel>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  value={form.domainId || "none"}
                  onValueChange={(v) => set("domainId", v === "none" ? "" : v)}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="No domain" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="none">No domain</SelectItem>
                    {DOMAINS.map((d) => (
                      <SelectItem
                        key={d.key}
                        value={domains.find((dd) => dd.key === d.key)?.id || d.key}
                      >
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ background: d.color }} />
                          {d.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={form.projectId || "none"}
                  onValueChange={(v) => set("projectId", v === "none" ? "" : v)}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="No project" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="none">No project</SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                          {p.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Section: Commitment & Obligations */}
            <div>
              <SectionLabel icon="ShieldCheck">Trạng thái</SectionLabel>
              <div
                role="radiogroup"
                aria-label="Trạng thái"
                className="inline-flex flex-wrap gap-0.5 rounded-md border border-border bg-muted p-0.5"
              >
                {COMMITMENT_OPTIONS.map((opt, index) => {
                  const selected = form.commitment === opt.value;
                  return (
                    <button
                      key={opt.value}
                      ref={(el) => {
                        commitmentRadioRefs.current[index] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => set("commitment", opt.value)}
                      onKeyDown={(e) => handleCommitmentKeyDown(e, index)}
                      className={cn(
                        "rounded-[6px] px-3 py-1.5 text-sm font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "border border-border bg-background text-foreground shadow-xs"
                          : "border border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {isCommitted ? (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="editor-due-date">Ngày</Label>
                      <Input
                        id="editor-due-date"
                        type="date"
                        value={form.dueDate}
                        onChange={(e) => set("dueDate", e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="editor-promised-to">Hứa với</Label>
                      <Input
                        id="editor-promised-to"
                        value={form.promisedTo}
                        maxLength={120}
                        placeholder="Tên người chờ (tùy chọn)"
                        onChange={(e) => set("promisedTo", e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <Switch
                      id="editor-hard-deadline"
                      checked={form.hardDeadline}
                      onCheckedChange={(v) => set("hardDeadline", v)}
                      className="mt-0.5"
                    />
                    <div className="space-y-1">
                      <Label htmlFor="editor-hard-deadline" className="cursor-pointer">
                        Hạn thật
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        Hai ô này chỉ hiện khi Cam kết hoặc Đã xếp lịch.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-sm text-muted-foreground">
                  Ý tưởng không có hạn hay lời hứa. Đổi sang Cam kết khi bạn sẵn sàng giữ lời.
                </p>
              )}
            </div>

            {/* Section: Status, Priority & Energy */}
            <div>
              <SectionLabel icon="SlidersHorizontal">Status & Priority</SectionLabel>
              <div className={cn("grid gap-2", isTaskOrEvent ? "grid-cols-3" : "grid-cols-2")}>
                <Select
                  value={form.status}
                  onValueChange={(v) => isItemStatus(v) && set("status", v)}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inbox">📥 Inbox</SelectItem>
                    <SelectItem value="active">✓ Active</SelectItem>
                    <SelectItem value="done">✓ Done</SelectItem>
                    <SelectItem value="snoozed">⏰ Snoozed</SelectItem>
                    <SelectItem value="archived">📦 Archived</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={String(form.priority)}
                  onValueChange={(v) => set("priority", Number(v))}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITY_META.map((p) => (
                      <SelectItem key={p.value} value={String(p.value)}>
                        <span className="inline-flex items-center gap-1.5">
                          {p.value > 0 && (
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ background: p.color }}
                            />
                          )}
                          {p.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isTaskOrEvent && (
                  <Select
                    value={String(form.energy ?? 0)}
                    onValueChange={(v) => set("energy", Number(v))}
                  >
                    <SelectTrigger className="h-9" aria-label="Energy">
                      <SelectValue placeholder="Energy" />
                    </SelectTrigger>
                    <SelectContent>
                      {ENERGY_META.map((en) => (
                        <SelectItem key={en.value} value={String(en.value)}>
                          <span className="inline-flex items-center gap-1.5">
                            {en.value > 0 && (
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ background: en.color }}
                              />
                            )}
                            {en.value === 0 ? "Energy: —" : `Energy: ${en.name}`}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            {/* Section: Timing */}
            {(typeMeta.hasDate ||
              form.type === "task" ||
              form.type === "finance" ||
              form.type === "event" ||
              form.type === "journal") && (
              <div>
                <SectionLabel icon="CalendarClock">Timing</SectionLabel>
                <div>
                  <Input
                    type="datetime-local"
                    value={toDateInput(form.scheduledAt)}
                    onChange={(e) => set("scheduledAt", e.target.value)}
                    className="h-9"
                  />
                  <p className="mt-1 text-[10px] text-muted-foreground">Scheduled / logged at</p>
                </div>
                {isTaskOrEvent && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      Duration:
                    </span>
                    {DURATION_CHIPS.map((mins) => {
                      const active = Number(form.durationMinutes) === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => set("durationMinutes", active ? null : mins)}
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-xs font-medium transition-all",
                            active
                              ? "border-transparent text-white shadow-sm"
                              : "border-border/60 text-muted-foreground hover:bg-muted/50",
                          )}
                          style={active ? { background: typeMeta.color } : {}}
                        >
                          {mins}m
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Type-specific metadata */}
            {isFinance && (
              <MetadataSection icon="Wallet" label="Finance details" color={typeMeta.color}>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <FieldLabel>Kind</FieldLabel>
                    <Select
                      value={form.metadata?.kind || "expense"}
                      onValueChange={(v) => setMeta("kind", v)}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="expense">Expense</SelectItem>
                        <SelectItem value="income">Income</SelectItem>
                        <SelectItem value="goal">Savings goal</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Currency</FieldLabel>
                    <Select value={financeCurrency} onValueChange={(v) => setMeta("currency", v)}>
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="VND">VND (₫)</SelectItem>
                        <SelectItem value="USD">USD ($)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Amount ({financeCurrency})</FieldLabel>
                    <Input
                      type="number"
                      step={financeCurrency === "VND" ? "1000" : "0.01"}
                      value={form.metadata?.amount ?? ""}
                      onChange={(e) => setMeta("amount", e.target.value)}
                      className="h-9"
                      placeholder={financeCurrency === "VND" ? "0" : "0.00"}
                    />
                  </div>
                  {form.metadata?.kind === "goal" ? (
                    <div>
                      <FieldLabel>Saved so far ({financeCurrency})</FieldLabel>
                      <Input
                        type="number"
                        step={financeCurrency === "VND" ? "1000" : "0.01"}
                        value={form.metadata?.current ?? ""}
                        onChange={(e) => setMeta("current", e.target.value)}
                        className="h-9"
                        placeholder={financeCurrency === "VND" ? "0" : "0.00"}
                      />
                    </div>
                  ) : (
                    <div>
                      <FieldLabel>Recurrence</FieldLabel>
                      <Select
                        value={form.metadata?.recurring || "one-time"}
                        onValueChange={(v) => setMeta("recurring", v)}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="one-time">One-time</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="weekly">Weekly</SelectItem>
                          <SelectItem value="yearly">Yearly</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </MetadataSection>
            )}

            {isHabit && (
              <MetadataSection icon="Repeat" label="Habit setup" color={typeMeta.color}>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-1">
                    <FieldLabel>Cadence</FieldLabel>
                    <Select
                      value={form.metadata?.cadence || "daily"}
                      onValueChange={(v) => setMeta("cadence", v)}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="daily">Daily</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                        <SelectItem value="weekdays">Weekdays</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Target</FieldLabel>
                    <Input
                      type="number"
                      value={form.metadata?.target || ""}
                      onChange={(e) => setMeta("target", e.target.value)}
                      className="h-9"
                      placeholder="1"
                    />
                  </div>
                  <div>
                    <FieldLabel>Unit</FieldLabel>
                    <Input
                      value={form.metadata?.unit || ""}
                      onChange={(e) => setMeta("unit", e.target.value)}
                      className="h-9"
                      placeholder="min"
                    />
                  </div>
                </div>
              </MetadataSection>
            )}

            {isBookmark && (
              <MetadataSection
                icon="Bookmark"
                label={
                  form.metadata?.medium === "book"
                    ? "Book details"
                    : form.metadata?.medium === "movie" || form.metadata?.medium === "video"
                      ? "Watch list"
                      : "Media details"
                }
                color={typeMeta.color}
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <FieldLabel>Medium</FieldLabel>
                    <Select
                      value={form.metadata?.medium || "book"}
                      onValueChange={(v) => setMeta("medium", v)}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="book">Book</SelectItem>
                        <SelectItem value="article">Article</SelectItem>
                        <SelectItem value="course">Course</SelectItem>
                        <SelectItem value="movie">Movie</SelectItem>
                        <SelectItem value="video">Video</SelectItem>
                        <SelectItem value="podcast">Podcast</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Author / Creator</FieldLabel>
                    <Input
                      value={form.metadata?.author || ""}
                      onChange={(e) => setMeta("author", e.target.value)}
                      className="h-9"
                      placeholder="Name…"
                    />
                  </div>
                  <div className="col-span-2">
                    <FieldLabel>URL</FieldLabel>
                    <Input
                      value={form.metadata?.url || ""}
                      onChange={(e) => setMeta("url", e.target.value)}
                      className="h-9"
                      placeholder="https://…"
                    />
                  </div>

                  {/* Reading progress for books */}
                  {form.metadata?.medium === "book" && (
                    <>
                      <div>
                        <FieldLabel>Current page</FieldLabel>
                        <Input
                          type="number"
                          min={0}
                          value={form.metadata?.currentPage || ""}
                          onChange={(e) => setMeta("currentPage", Number(e.target.value) || 0)}
                          className="h-9"
                          placeholder="0"
                        />
                      </div>
                      <div>
                        <FieldLabel>Total pages</FieldLabel>
                        <Input
                          type="number"
                          min={1}
                          value={form.metadata?.totalPages || ""}
                          onChange={(e) => setMeta("totalPages", Number(e.target.value) || 0)}
                          className="h-9"
                          placeholder="e.g. 320"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <FieldLabel>Status</FieldLabel>
                    <Select
                      value={form.metadata?.status || "queued"}
                      onValueChange={(v) => setMeta("status", v)}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="queued">
                          {form.metadata?.medium === "movie" || form.metadata?.medium === "video"
                            ? "Want to watch"
                            : "Queued"}
                        </SelectItem>
                        <SelectItem value="reading">
                          {form.metadata?.medium === "book"
                            ? "Reading"
                            : form.metadata?.medium === "movie" || form.metadata?.medium === "video"
                              ? "Watching"
                              : "In progress"}
                        </SelectItem>
                        <SelectItem value="finished">
                          {form.metadata?.medium === "movie" || form.metadata?.medium === "video"
                            ? "Watched"
                            : "Finished"}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Rating</FieldLabel>
                    <Select
                      value={String(form.metadata?.rating || 0)}
                      onValueChange={(v) => setMeta("rating", Number(v))}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[0, 1, 2, 3, 4, 5].map((r) => (
                          <SelectItem key={r} value={String(r)}>
                            {r === 0 ? "Not rated" : `${r} ★`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </MetadataSection>
            )}

            {isContact && (
              <MetadataSection icon="User" label="Contact details" color={typeMeta.color}>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <FieldLabel>Relationship</FieldLabel>
                    <Input
                      value={form.metadata?.relationship || ""}
                      onChange={(e) => setMeta("relationship", e.target.value)}
                      className="h-9"
                      placeholder="friend, mentor…"
                    />
                  </div>
                  <div>
                    <FieldLabel>Birthday</FieldLabel>
                    <Input
                      type="date"
                      value={form.metadata?.birthday ? form.metadata.birthday.slice(0, 10) : ""}
                      onChange={(e) => setMeta("birthday", e.target.value)}
                      className="h-9"
                    />
                  </div>
                </div>
              </MetadataSection>
            )}

            {isSymptom && (
              <MetadataSection icon="Thermometer" label="Symptom details" color={typeMeta.color}>
                <div>
                  <FieldLabel>Severity (1-5)</FieldLabel>
                  <Input
                    type="number"
                    min={1}
                    max={5}
                    value={form.metadata?.severity || ""}
                    onChange={(e) => setMeta("severity", e.target.value)}
                    className="h-9"
                  />
                </div>
              </MetadataSection>
            )}

            {isMedication && (
              <MetadataSection icon="Pill" label="Medication details" color={typeMeta.color}>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <FieldLabel>Dose</FieldLabel>
                    <Input
                      value={form.metadata?.dose || ""}
                      onChange={(e) => setMeta("dose", e.target.value)}
                      className="h-9"
                      placeholder="100mg"
                    />
                  </div>
                  <div>
                    <FieldLabel>Frequency</FieldLabel>
                    <Input
                      value={form.metadata?.frequency || ""}
                      onChange={(e) => setMeta("frequency", e.target.value)}
                      className="h-9"
                      placeholder="daily"
                    />
                  </div>
                </div>
              </MetadataSection>
            )}

            {/* Section: Notes */}
            <div>
              <SectionLabel icon="FileText">Notes</SectionLabel>
              <Textarea
                rows={4}
                value={form.content || ""}
                onChange={(e) => set("content", e.target.value)}
                placeholder="Add details… (Markdown supported)"
                className="resize-none"
              />
            </div>

            {/* Section: Tags */}
            <div>
              <SectionLabel icon="Tags">Tags</SectionLabel>
              <div className="flex flex-wrap gap-1.5 rounded-lg border border-border/60 bg-background p-2">
                {form.tagNames?.map((t: string) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium"
                  >
                    #{t}
                    <button
                      type="button"
                      onClick={() =>
                        set(
                          "tagNames",
                          form.tagNames.filter((x: string) => x !== t),
                        )
                      }
                      className="text-muted-foreground transition-colors hover:text-rose-500"
                    >
                      <Icon name="X" className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  list="tag-suggestions"
                  placeholder="add tag…"
                  className="min-w-[80px] flex-1 bg-transparent text-xs outline-none"
                />
                <datalist id="tag-suggestions">
                  {tags.map((t) => (
                    <option key={t.id} value={t.name} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>
        </div>

        {/* ── Sticky footer ── */}
        <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-border/60 bg-background/95 px-6 py-3 backdrop-blur-md">
          <Button variant="ghost" onClick={closeItemEditor} className="h-9">
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={create.isPending || update.isPending}
            className="h-9 gap-1.5"
            style={{ background: typeMeta.color, color: "white" }}
          >
            <Icon name={form.id ? "Save" : "Plus"} className="h-3.5 w-3.5" />
            {form.id ? "Save changes" : "Create"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Helper components ──
function SectionLabel({ children, icon }: { children: React.ReactNode; icon: string }) {
  return (
    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      <Icon name={icon} className="h-3 w-3" />
      {children}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
      {children}
    </p>
  );
}

function MetadataSection({
  icon,
  label,
  color,
  children,
}: {
  icon: string;
  label: string;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl border p-3"
      style={{ borderColor: `${color}30`, background: `${color}08` }}
    >
      <div
        className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
        style={{ color }}
      >
        <Icon name={icon} className="h-3 w-3" />
        {label}
      </div>
      {children}
    </div>
  );
}
