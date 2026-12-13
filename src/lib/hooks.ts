"use client";

import { useCallback, useSyncExternalStore } from "react";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateKeyInTimezone, getMsUntilNextDayInTimezone } from "@/lib/ai/timezone";
import type { SchedulerResult } from "@/lib/services/scheduler";
import { resolveNotificationPrefs } from "@/lib/notification-policy";
import type { UpdatePreferencesInput } from "@/lib/validators";
import { useLifeOS } from "@/store/life-os";
import type {
  AgentMessageItem,
  AgentToolCall,
  ApiTokenSummary,
  CalendarResponse,
  CleanSlateApplyPayload,
  CleanSlateApplyResponse,
  CleanSlateDismissResponse,
  CleanSlatePreviewDTO,
  CleanSlateUndoResponse,
  CreateFinanceAccountPayload,
  CreateFinanceTransactionPayload,
  CreateItemPayload,
  CreateLinkPayload,
  CreateProjectPayload,
  CreateReviewPayload,
  CsvExportType,
  DashboardStatsDTO,
  DeleteResponse,
  DomainDTO,
  FinanceAccountDTO,
  FinanceBudgetDTO,
  FinanceBudgetItem,
  FinanceInstallmentItem,
  FinanceSavingsGoal,
  FinanceSubscriptionItem,
  FinanceSummaryDTO,
  FinanceTransactionDTO,
  GoogleCalendarStatus,
  GraphResponse,
  HabitLogDTO,
  HabitToggleResponse,
  InsightsResponse,
  ItemDetailDTO,
  ItemDTO,
  LinkDTO,
  NextTaskResponse,
  OnThisDayResponse,
  PendingActionExecutionResult,
  PendingActionItem,
  PendingActionPayload,
  PreferencesDTO,
  ProjectDetailResponse,
  ProjectDTO,
  ProjectWithStatsDTO,
  QuickCapturePayload,
  ReviewDTO,
  SafeToSpendResult,
  SearchResponse,
  SlackStatus,
  TagDTO,
  UpdateFinanceAccountPayload,
  UpdateFinanceTransactionPayload,
  UpdateItemPayload,
  UpdateProjectPayload,
  UpdateReviewPayload,
  UpdateSafeToSpendSettingsPayload,
  UpsertFinanceBudgetPayload,
} from "@/types/life-os";

export type {
  PendingActionItem,
  AgentToolCall,
  AgentMessageItem,
  SlackStatus,
  FinanceAccountDTO,
  FinanceBudgetItem,
  FinanceInstallmentItem,
  FinanceSubscriptionItem,
  FinanceSavingsGoal,
  SafeToSpendResult,
  GoogleCalendarStatus,
  ApiTokenSummary,
  CsvExportType,
};
export type FinanceSummary = FinanceSummaryDTO;

export const qk = {
  items: (params?: Record<string, string>) => ["items", params] as const,
  item: (id: string) => ["item", id] as const,
  inbox: ["inbox"] as const,
  projects: ["projects"] as const,
  project: (id: string) => ["project", id] as const,
  calendar: (params?: Record<string, string>) => ["calendar", params] as const,
  reviews: (type?: string) => ["reviews", type] as const,
  stats: ["stats"] as const,
  tags: ["tags"] as const,
  domains: ["domains"] as const,
  search: (q: string) => ["search", q] as const,
  habitLogs: (id: string) => ["habitLogs", id] as const,
  insights: ["insights"] as const,
  graph: (params?: Record<string, string>) => ["graph", params] as const,
  onThisDay: ["onThisDay"] as const,
  actions: (status = "pending") => ["actions", status] as const,
  aiChat: (threadId = "web-main") => ["aiChat", threadId] as const,
  slackStatus: ["slackStatus"] as const,
  financeSummary: (month: string) => ["finance", "summary", month] as const,
  financeAccounts: ["finance", "accounts"] as const,
  safeToSpend: (purchaseAmount?: number) =>
    purchaseAmount !== undefined
      ? (["finance", "safe-to-spend", purchaseAmount] as const)
      : (["finance", "safe-to-spend"] as const),
  googleStatus: ["googleStatus"] as const,
  apiTokens: ["api-tokens"] as const,
  nextTask: ["next-task"] as const,
  cleanSlate: ["clean-slate"] as const,
  preferences: ["preferences"] as const,
};

export class ApiFetchError extends Error {
  readonly status: number;
  readonly serverMessage: string | null;

  constructor(status: number, rawBody: string, statusText: string) {
    let serverMessage: string | null = null;
    const trimmed = rawBody.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
        if (typeof parsed.error === "string" && parsed.error.trim()) {
          serverMessage = parsed.error.trim();
        } else if (typeof parsed.message === "string" && parsed.message.trim()) {
          serverMessage = parsed.message.trim();
        }
      } catch {
        serverMessage = null;
      }
    }
    super(serverMessage || trimmed || statusText || `HTTP ${status}`);
    this.name = "ApiFetchError";
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

async function jfetch<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...opts?.headers },
    ...opts,
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new ApiFetchError(res.status, txt, res.statusText);
  }
  return res.json() as Promise<T>;
}

// ── Items ──
export function useItems(params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  return useQuery({
    queryKey: qk.items(params),
    queryFn: () => jfetch<{ items: ItemDTO[] }>(`/api/items${qs ? `?${qs}` : ""}`),
  });
}

export function useItem(id: string | null) {
  return useQuery({
    queryKey: qk.item(id!),
    queryFn: () => jfetch<ItemDetailDTO>(`/api/items/${id}`),
    enabled: !!id,
  });
}

function invalidateItemDependents(
  qc: ReturnType<typeof useQueryClient>,
  extraKeys: ReadonlyArray<readonly unknown[]> = [],
) {
  for (const queryKey of [
    ["items"],
    qk.stats,
    ["calendar"],
    qk.nextTask,
    qk.cleanSlate,
    ...extraKeys,
  ]) {
    void qc.invalidateQueries({ queryKey });
  }
}

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateItemPayload) =>
      jfetch<ItemDTO>("/api/items", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () =>
      invalidateItemDependents(qc, [qk.inbox, ["project"], ["projects"], ["finance"]]),
  });
}

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateItemPayload & { id: string }) =>
      jfetch<ItemDTO>(`/api/items/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: (_d, vars) =>
      invalidateItemDependents(qc, [
        qk.item(vars.id),
        qk.inbox,
        ["project"],
        ["projects"],
        ["finance"],
      ]),
  });
}

export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => jfetch<DeleteResponse>(`/api/items/${id}`, { method: "DELETE" }),
    onSuccess: () =>
      invalidateItemDependents(qc, [qk.inbox, ["project"], ["projects"], ["finance"]]),
  });
}

// ── Inbox ──
export function useInbox() {
  return useQuery({
    queryKey: qk.inbox,
    queryFn: () => jfetch<{ items: ItemDTO[] }>("/api/inbox"),
  });
}

export function useQuickCapture() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuickCapturePayload) =>
      jfetch<ItemDTO>("/api/inbox", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.inbox });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

// ── Projects ──
export function useProjects() {
  return useQuery({
    queryKey: qk.projects,
    queryFn: () => jfetch<{ projects: ProjectWithStatsDTO[] }>("/api/projects"),
  });
}

export function useProject(id: string | null) {
  return useQuery({
    queryKey: qk.project(id!),
    queryFn: () => jfetch<ProjectDetailResponse>(`/api/projects/${id}`),
    enabled: !!id,
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProjectPayload) =>
      jfetch<ProjectDTO>("/api/projects", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.projects }),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateProjectPayload & { id: string }) =>
      jfetch<ProjectDTO>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: qk.projects });
      qc.invalidateQueries({ queryKey: qk.project(vars.id) });
    },
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => jfetch<DeleteResponse>(`/api/projects/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.projects }),
  });
}

// ── Calendar ──
export function useCalendar(params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  return useQuery({
    queryKey: qk.calendar(params),
    queryFn: () => jfetch<CalendarResponse>(`/api/calendar?${qs}`),
  });
}

// ── Reviews ──
export function useReviews(type?: string) {
  const qs = type ? `?type=${type}` : "";
  return useQuery({
    queryKey: qk.reviews(type),
    queryFn: () => jfetch<{ reviews: ReviewDTO[] }>(`/api/reviews${qs}`),
  });
}

export function useCreateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReviewPayload) =>
      jfetch<ReviewDTO>("/api/reviews", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviews"] });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

export function useUpdateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateReviewPayload & { id: string }) =>
      jfetch<ReviewDTO>(`/api/reviews/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}

export function useDeleteReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => jfetch<DeleteResponse>(`/api/reviews/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}

// ── Stats ──
export function useStats() {
  return useQuery({ queryKey: qk.stats, queryFn: () => jfetch<DashboardStatsDTO>("/api/stats") });
}

// ── Tags ──
export function useTags() {
  return useQuery({ queryKey: qk.tags, queryFn: () => jfetch<{ tags: TagDTO[] }>("/api/tags") });
}

// ── Domains ──
export function useDomains() {
  return useQuery({
    queryKey: qk.domains,
    queryFn: () => jfetch<{ domains: DomainDTO[] }>("/api/domains"),
  });
}

// ── Insights ──
export function useInsights() {
  return useQuery({
    queryKey: qk.insights,
    queryFn: () => jfetch<InsightsResponse>("/api/insights"),
  });
}

// ── Graph ──
export function useGraph(params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  return useQuery({
    queryKey: qk.graph(params),
    queryFn: () => jfetch<GraphResponse>(`/api/graph?${qs}`),
  });
}

// ── Export ──
export function downloadCSV(type: CsvExportType) {
  const a = document.createElement("a");
  a.href = `/api/export?type=${type}`;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ── On this day ──
export function useOnThisDay() {
  return useQuery({
    queryKey: qk.onThisDay,
    queryFn: () => jfetch<OnThisDayResponse>("/api/on-this-day"),
  });
}

// ── Scheduler ──
export function useRunScheduler() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => jfetch<SchedulerResult>("/api/scheduler", { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: qk.stats });
      qc.invalidateQueries({ queryKey: qk.calendar() });
      qc.invalidateQueries({ queryKey: qk.insights });
    },
  });
}

// ── Search ──
export function useSearch(q: string) {
  return useQuery({
    queryKey: qk.search(q),
    queryFn: () => jfetch<SearchResponse>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
  });
}

// ── Habit logs & timezone day helpers ──
export function invalidateHabitDayQueries(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: ["habitLogs"] });
  void qc.invalidateQueries({ queryKey: ["items"] });
  void qc.invalidateQueries({ queryKey: ["item"] });
  void qc.invalidateQueries({ queryKey: qk.stats });
}

export function applyHydratedPreferences(
  prefs: Partial<Pick<PreferencesDTO, "currency" | "timezone">>,
  qc?: QueryClient,
): boolean {
  const state = useLifeOS.getState();
  if (prefs.currency === "USD" || prefs.currency === "VND") {
    state.setCurrency(prefs.currency);
  }
  const nextTimezone = typeof prefs.timezone === "string" ? prefs.timezone.trim() : "";
  const timezoneChanged = Boolean(nextTimezone && nextTimezone !== state.timezone);
  if (timezoneChanged) {
    state.setTimezone(nextTimezone);
    if (qc) {
      invalidateHabitDayQueries(qc);
    }
  }
  return timezoneChanged;
}

export function subscribeTodayKey(
  timezone: string,
  onDayChange: (nextKey: string) => void,
): () => void {
  let currentKey = formatDateKeyInTimezone(new Date(), timezone);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const checkAndReschedule = () => {
    if (disposed) return;
    const now = new Date();
    const nextKey = formatDateKeyInTimezone(now, timezone);
    if (nextKey !== currentKey) {
      currentKey = nextKey;
      onDayChange(nextKey);
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(checkAndReschedule, getMsUntilNextDayInTimezone(now, timezone));
  };

  timer = setTimeout(checkAndReschedule, getMsUntilNextDayInTimezone(new Date(), timezone));

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      checkAndReschedule();
    }
  };
  const onFocus = () => {
    checkAndReschedule();
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", onFocus);
  }

  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", onFocus);
    }
  };
}

export function useTodayKey(timezone: string): string {
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      subscribeTodayKey(timezone, () => {
        onStoreChange();
      }),
    [timezone],
  );
  const getSnapshot = () => formatDateKeyInTimezone(new Date(), timezone);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useHabitLogs(id: string | null) {
  return useQuery({
    queryKey: qk.habitLogs(id!),
    queryFn: () => jfetch<{ logs: HabitLogDTO[] }>(`/api/items/${id}/habit-logs`),
    enabled: !!id,
  });
}

export function toggleHabitLog({
  id,
  date,
  value,
}: {
  id: string;
  date?: string;
  value?: number;
}): Promise<HabitToggleResponse> {
  const body: { date?: string; value?: number } = {};
  if (date !== undefined) body.date = date;
  if (value !== undefined) body.value = value;
  return jfetch<HabitToggleResponse>(`/api/items/${id}/habit-logs`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function useToggleHabit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleHabitLog,
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: qk.item(vars.id) });
      qc.invalidateQueries({ queryKey: qk.habitLogs(vars.id) });
      qc.invalidateQueries({ queryKey: qk.stats });
      qc.invalidateQueries({ queryKey: ["items"] });
    },
  });
}

// ── Links ──
export function useCreateLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fromId, ...body }: CreateLinkPayload) =>
      jfetch<LinkDTO>(`/api/items/${fromId}/links`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: qk.item(vars.fromId) });
    },
  });
}

export function useDeleteLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fromId, toId, type }: { fromId: string; toId: string; type?: string }) =>
      jfetch<DeleteResponse>(`/api/items/${fromId}/links?toId=${toId}&type=${type || "related"}`, {
        method: "DELETE",
      }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: qk.item(vars.fromId) });
    },
  });
}

// ── Pending Actions (HITL) ──
export function usePendingActions(status = "pending") {
  return useQuery({
    queryKey: qk.actions(status),
    queryFn: () =>
      jfetch<{ actions: PendingActionItem[] }>(`/api/actions?status=${encodeURIComponent(status)}`),
  });
}

export function useResolvePendingAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      decision,
      editedPayload,
    }: {
      id: string;
      decision: "approve" | "reject" | "edit";
      editedPayload?: PendingActionPayload;
    }) =>
      jfetch<{ action: PendingActionItem; result?: PendingActionExecutionResult }>(
        `/api/actions/${id}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({ decision, ...(editedPayload ? { editedPayload } : {}) }),
        },
      ),
    onSuccess: () =>
      invalidateItemDependents(qc, [
        ["actions"],
        ["aiChat"],
        ["projects"],
        ["project"],
        ["finance"],
      ]),
  });
}

// ── Web AI Assistant ──
export function useAiChatHistory(threadId = "web-main") {
  return useQuery({
    queryKey: qk.aiChat(threadId),
    queryFn: () =>
      jfetch<{ messages: AgentMessageItem[]; pendingActions: PendingActionItem[] }>(
        `/api/ai/chat?threadId=${encodeURIComponent(threadId)}`,
      ),
  });
}

export function useSendAiMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ message, threadId = "web-main" }: { message: string; threadId?: string }) =>
      jfetch<{ reply: string; pendingActions: PendingActionItem[]; toolCalls: AgentToolCall[] }>(
        "/api/ai/chat",
        {
          method: "POST",
          body: JSON.stringify({ message, threadId }),
        },
      ),
    onSuccess: (_d, vars) =>
      invalidateItemDependents(qc, [
        ["aiChat", vars.threadId || "web-main"],
        ["aiChat"],
        ["actions"],
        ["projects"],
        ["finance"],
      ]),
  });
}

export function useTriggerAiProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      type: "plan_day" | "reflow_slipped" | "decompose_goal" | "weekly_review";
      goalText?: string;
      slipReason?: string;
    }) =>
      jfetch<{ reply: string; pendingActions: PendingActionItem[] }>("/api/ai/propose", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["actions"] });
      qc.invalidateQueries({ queryKey: ["aiChat"] });
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: qk.stats });
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

// ── Slack Integration Status ──
export function useSlackStatus() {
  return useQuery({
    queryKey: qk.slackStatus,
    queryFn: () => jfetch<SlackStatus>("/api/slack/status"),
  });
}

// ── Finance (Monthly VND) ──
export function useFinanceSummary(month: string) {
  return useQuery({
    queryKey: qk.financeSummary(month),
    queryFn: () =>
      jfetch<FinanceSummaryDTO>(`/api/finance/summary?month=${encodeURIComponent(month)}`),
    enabled: !!month,
  });
}

export function useCreateFinanceTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateFinanceTransactionPayload) =>
      jfetch<{ transaction: FinanceTransactionDTO }>("/api/finance/transactions", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance"] });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

export function useUpdateFinanceTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateFinanceTransactionPayload & { id: string }) =>
      jfetch<{ transaction: FinanceTransactionDTO }>(`/api/finance/transactions/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance"] });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

export function useDeleteFinanceTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      jfetch<{ ok: boolean }>(`/api/finance/transactions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance"] });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

export function useUpsertFinanceBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpsertFinanceBudgetPayload) =>
      jfetch<{ budget: FinanceBudgetDTO }>("/api/finance/budgets", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

export function useDeleteFinanceBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      jfetch<{ ok: boolean }>(`/api/finance/budgets?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

export function usePayInstallment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      logTransaction?: boolean;
      occurredAt?: string;
      expectedPaidCount?: number;
    }) =>
      jfetch<{ installment: FinanceInstallmentItem; transactionId: string | null }>(
        `/api/finance/installments/${encodeURIComponent(id)}/pay`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      ),
    onSuccess: (_d, vars) => {
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: qk.item(vars.id) });
      void qc.invalidateQueries({ queryKey: qk.stats });
      void qc.invalidateQueries({ queryKey: ["calendar"] });
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: ["finance"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
    },
  });
}

export function useSafeToSpend(purchaseAmount?: number) {
  const qs =
    purchaseAmount !== undefined && Number.isFinite(purchaseAmount) && purchaseAmount > 0
      ? `?purchase=${encodeURIComponent(String(purchaseAmount))}`
      : "";
  return useQuery({
    queryKey: qk.safeToSpend(purchaseAmount),
    queryFn: () => jfetch<SafeToSpendResult>(`/api/finance/safe-to-spend${qs}`),
  });
}

export function useFinanceAccounts(enabled = true) {
  return useQuery({
    queryKey: qk.financeAccounts,
    queryFn: () => jfetch<{ accounts: FinanceAccountDTO[] }>("/api/finance/accounts"),
    enabled,
  });
}

export function useCreateFinanceAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateFinanceAccountPayload) =>
      jfetch<{ account: FinanceAccountDTO }>("/api/finance/accounts", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

export function useUpdateFinanceAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateFinanceAccountPayload & { id: string }) =>
      jfetch<{ account: FinanceAccountDTO }>(`/api/finance/accounts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

export function useDeleteFinanceAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      jfetch<{ ok: boolean }>(`/api/finance/accounts/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

export function useUpdateSafeToSpendSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSafeToSpendSettingsPayload) =>
      jfetch<PreferencesDTO>("/api/preferences", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

// ── Google Calendar Integration ──
export function useGoogleCalendarStatus() {
  return useQuery({
    queryKey: qk.googleStatus,
    queryFn: () => jfetch<GoogleCalendarStatus>("/api/integrations/google/status"),
  });
}

export function useSyncGoogleCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      jfetch<{ pulled: number; pushed: number; deleted: number; lastSyncedAt: string }>(
        "/api/integrations/google/sync",
        { method: "POST" },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.googleStatus });
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: qk.stats });
    },
  });
}

export function useDisconnectGoogleCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      jfetch<{ ok: boolean }>("/api/integrations/google/disconnect", { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.googleStatus });
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["calendar"] });
    },
  });
}

// ── MCP / API Tokens ──
export function useApiTokens() {
  return useQuery({
    queryKey: qk.apiTokens,
    queryFn: () => jfetch<{ tokens: ApiTokenSummary[] }>("/api/tokens"),
  });
}

export function useCreateApiToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string }) =>
      jfetch<{ token: ApiTokenSummary; rawToken: string }>("/api/tokens", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.apiTokens });
    },
  });
}

export function useRevokeApiToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      jfetch<{ token: ApiTokenSummary }>(`/api/tokens/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.apiTokens });
    },
  });
}

// ── Next Task & Clean Slate ──
export function useNextTask() {
  return useQuery({
    queryKey: qk.nextTask,
    queryFn: () => jfetch<NextTaskResponse>("/api/next-task"),
  });
}

export function useCleanSlate() {
  return useQuery({
    queryKey: qk.cleanSlate,
    queryFn: () => jfetch<CleanSlatePreviewDTO>("/api/clean-slate"),
  });
}

export function useApplyCleanSlate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CleanSlateApplyPayload) =>
      jfetch<CleanSlateApplyResponse>("/api/clean-slate", {
        method: "POST",
        body: JSON.stringify({ action: "apply", ...body }),
      }),
    onSuccess: () => invalidateItemDependents(qc, [["actions"]]),
  });
}

export function useUndoCleanSlate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      jfetch<CleanSlateUndoResponse>("/api/clean-slate", {
        method: "POST",
        body: JSON.stringify({ action: "undo" }),
      }),
    onSuccess: () => invalidateItemDependents(qc, [["actions"]]),
  });
}

export function useDismissCleanSlate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      jfetch<CleanSlateDismissResponse>("/api/clean-slate", {
        method: "POST",
        body: JSON.stringify({ action: "dismiss" }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.cleanSlate });
    },
  });
}

// ── Preferences ──
export function usePreferences() {
  return useQuery({
    queryKey: qk.preferences,
    queryFn: () => jfetch<PreferencesDTO>("/api/preferences"),
  });
}

export function useUpdatePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdatePreferencesInput) =>
      jfetch<PreferencesDTO>("/api/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: qk.preferences });
      const previous = qc.getQueryData<PreferencesDTO>(qk.preferences);
      if (previous) {
        qc.setQueryData<PreferencesDTO>(qk.preferences, {
          ...previous,
          ...(patch.aiEnabled !== undefined ? { aiEnabled: patch.aiEnabled } : {}),
          ...(patch.aiSmartInbox !== undefined ? { aiSmartInbox: patch.aiSmartInbox } : {}),
          ...(patch.aiProvider !== undefined ? { aiProvider: patch.aiProvider } : {}),
          ...(patch.aiBaseUrl !== undefined ? { aiBaseUrl: patch.aiBaseUrl } : {}),
          ...(patch.aiModel !== undefined ? { aiModel: patch.aiModel } : {}),
          ...(patch.qrLoginEnabled !== undefined ? { qrLoginEnabled: patch.qrLoginEnabled } : {}),
          ...(patch.notificationsEnabled !== undefined
            ? { notificationsEnabled: patch.notificationsEnabled }
            : {}),
          ...(patch.currency !== undefined ? { currency: patch.currency } : {}),
          ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
          notifications: patch.notifications
            ? resolveNotificationPrefs({ ...previous.notifications, ...patch.notifications })
            : previous.notifications,
        });
      }
      return { previous };
    },
    onError: (_err, _patch, context) => {
      if (context?.previous) {
        qc.setQueryData(qk.preferences, context.previous);
      }
    },
    onSuccess: (data) => {
      qc.setQueryData(qk.preferences, data);
      void qc.invalidateQueries({ queryKey: qk.preferences });
    },
  });
}
