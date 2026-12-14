"use client";

import { useCallback, useSyncExternalStore } from "react";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { extractJsonErrorMessage } from "@/lib/api";
import { formatDateKeyInTimezone, getMsUntilNextDayInTimezone } from "@/lib/ai/timezone";
import type { SchedulerResult } from "@/lib/services/scheduler";
import type { HabitLevel } from "@/lib/constants";
import { resolveNotificationPrefs } from "@/lib/notification-policy";
import type { UpdatePreferencesInput, UsageEventInput } from "@/lib/validators";
import { useLifeOS } from "@/store/life-os";
import type {
  AgentMessageItem,
  AgentToolCall,
  ApiTokenSummary,
  CheckInDTO,
  FocusTodayDTO,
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
  UpdateItemPayload,
  UpdateReviewPayload,
  UpdateSafeToSpendSettingsPayload,
  UpsertFinanceBudgetPayload,
} from "@/types/life-os";

export type {
  PendingActionItem,
  AgentMessageItem,
  FinanceAccountDTO,
  FinanceInstallmentItem,
  FinanceSubscriptionItem,
  FinanceSavingsGoal,
  ApiTokenSummary,
  CsvExportType,
};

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
  checkInToday: ["check-in", "today"] as const,
  focusToday: ["focus", "today"] as const,
  cleanSlate: ["clean-slate"] as const,
  preferences: ["preferences"] as const,
};

export class ApiFetchError extends Error {
  readonly status: number;
  readonly serverMessage: string | null;

  constructor(status: number, rawBody: string, statusText: string) {
    const trimmed = rawBody.trim();
    const serverMessage = extractJsonErrorMessage(rawBody);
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

type QueryKey = readonly unknown[];

function jmutate<T>(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  return jfetch<T>(url, body !== undefined ? { method, body: JSON.stringify(body) } : { method });
}

/** Fire and forget: metrics must never throw into, or wait inside, UI code. */
export function recordUsage(event: UsageEventInput): void {
  jfetch("/api/usage-events", {
    method: "POST",
    keepalive: true,
    body: JSON.stringify(event),
  }).catch(() => {});
}

function invalidateKeys(qc: QueryClient, keys: ReadonlyArray<QueryKey>): void {
  for (const queryKey of keys) {
    void qc.invalidateQueries({ queryKey });
  }
}

function useInvalidatingMutation<TData, TVars = void>(
  mutationFn: (vars: TVars) => Promise<TData>,
  keys: ReadonlyArray<QueryKey> | ((vars: TVars) => ReadonlyArray<QueryKey>),
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (_data, vars) => {
      invalidateKeys(qc, typeof keys === "function" ? keys(vars) : keys);
    },
  });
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

const ITEM_DEPENDENTS: readonly QueryKey[] = [
  ["items"],
  qk.stats,
  ["calendar"],
  qk.nextTask,
  qk.cleanSlate,
];
const ITEM_MUTATION_EXTRA: readonly QueryKey[] = [qk.inbox, ["project"], ["projects"], ["finance"]];

export function useCreateItem() {
  return useInvalidatingMutation(
    (body: CreateItemPayload) => jmutate<ItemDTO>("/api/items", "POST", body),
    [...ITEM_DEPENDENTS, ...ITEM_MUTATION_EXTRA],
  );
}

export function useUpdateItem() {
  return useInvalidatingMutation(
    ({ id, ...body }: UpdateItemPayload & { id: string }) =>
      jmutate<ItemDTO>(`/api/items/${id}`, "PATCH", body),
    (vars) => [...ITEM_DEPENDENTS, qk.item(vars.id), ...ITEM_MUTATION_EXTRA],
  );
}

export function useDeleteItem() {
  return useInvalidatingMutation(
    (id: string) => jmutate<DeleteResponse>(`/api/items/${id}`, "DELETE"),
    [...ITEM_DEPENDENTS, ...ITEM_MUTATION_EXTRA],
  );
}

// ── Inbox ──
export function useInbox() {
  return useQuery({
    queryKey: qk.inbox,
    queryFn: () => jfetch<{ items: ItemDTO[] }>("/api/inbox"),
  });
}

export function useQuickCapture() {
  return useInvalidatingMutation(
    (body: QuickCapturePayload) => jmutate<ItemDTO>("/api/inbox", "POST", body),
    [qk.inbox, qk.stats],
  );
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
    mutationFn: (body: CreateProjectPayload) => jmutate<ProjectDTO>("/api/projects", "POST", body),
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
  return useInvalidatingMutation(
    (body: CreateReviewPayload) => jmutate<ReviewDTO>("/api/reviews", "POST", body),
    [["reviews"], qk.stats],
  );
}

export function useUpdateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateReviewPayload & { id: string }) =>
      jmutate<ReviewDTO>(`/api/reviews/${id}`, "PATCH", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });
}

export function useDeleteReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => jmutate<DeleteResponse>(`/api/reviews/${id}`, "DELETE"),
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
  return useInvalidatingMutation(
    () => jmutate<SchedulerResult>("/api/scheduler", "POST"),
    [["items"], qk.stats, qk.calendar(), qk.insights],
  );
}

// ── Search ──
export function useSearch(q: string) {
  return useQuery({
    queryKey: qk.search(q),
    queryFn: () => jfetch<SearchResponse>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
  });
}

// ── Day-scoped queries & timezone day helpers ──
export function invalidateDayQueries(qc: QueryClient): void {
  invalidateKeys(qc, [
    ["habitLogs"],
    ["items"],
    ["item"],
    qk.stats,
    qk.checkInToday,
    qk.focusToday,
  ]);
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
      invalidateDayQueries(qc);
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
  level,
}: {
  id: string;
  date?: string;
  value?: number;
  level?: HabitLevel;
}): Promise<HabitToggleResponse> {
  const body: { date?: string; value?: number; level?: HabitLevel } = {};
  if (date !== undefined) body.date = date;
  if (value !== undefined) body.value = value;
  if (level !== undefined) body.level = level;
  return jmutate<HabitToggleResponse>(`/api/items/${id}/habit-logs`, "POST", body);
}

export function useToggleHabit() {
  return useInvalidatingMutation(toggleHabitLog, (vars) => [
    qk.item(vars.id),
    qk.habitLogs(vars.id),
    qk.stats,
    ["items"],
  ]);
}

// ── Links ──
export function useCreateLink() {
  return useInvalidatingMutation(
    ({ fromId, ...body }: CreateLinkPayload) =>
      jmutate<LinkDTO>(`/api/items/${fromId}/links`, "POST", body),
    (vars) => [qk.item(vars.fromId)],
  );
}

export function useDeleteLink() {
  return useInvalidatingMutation(
    ({ fromId, toId, type }: { fromId: string; toId: string; type?: string }) =>
      jmutate<DeleteResponse>(
        `/api/items/${fromId}/links?toId=${toId}&type=${type || "related"}`,
        "DELETE",
      ),
    (vars) => [qk.item(vars.fromId)],
  );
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
  return useInvalidatingMutation(
    ({
      id,
      decision,
      editedPayload,
    }: {
      id: string;
      decision: "approve" | "reject" | "edit";
      editedPayload?: PendingActionPayload;
    }) =>
      jmutate<{ action: PendingActionItem; result?: PendingActionExecutionResult }>(
        `/api/actions/${id}/resolve`,
        "POST",
        { decision, ...(editedPayload ? { editedPayload } : {}) },
      ),
    [...ITEM_DEPENDENTS, ["actions"], ["aiChat"], ["projects"], ["project"], ["finance"]],
  );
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
  return useInvalidatingMutation(
    ({ message, threadId = "web-main" }: { message: string; threadId?: string }) =>
      jmutate<{ reply: string; pendingActions: PendingActionItem[]; toolCalls: AgentToolCall[] }>(
        "/api/ai/chat",
        "POST",
        { message, threadId },
      ),
    (vars) => [
      ...ITEM_DEPENDENTS,
      ["aiChat", vars.threadId || "web-main"],
      ["aiChat"],
      ["actions"],
      ["projects"],
      ["finance"],
    ],
  );
}

export function useTriggerAiProposal() {
  return useInvalidatingMutation(
    (body: {
      type: "plan_day" | "reflow_slipped" | "decompose_goal" | "weekly_review";
      goalText?: string;
      slipReason?: string;
    }) =>
      jmutate<{ reply: string; pendingActions: PendingActionItem[] }>(
        "/api/ai/propose",
        "POST",
        body,
      ),
    [["actions"], ["aiChat"], ["items"], ["projects"], qk.stats, ["calendar"], ["finance"]],
  );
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
  return useInvalidatingMutation(
    (body: CreateFinanceTransactionPayload) =>
      jmutate<{ transaction: FinanceTransactionDTO }>("/api/finance/transactions", "POST", body),
    [["finance"], qk.stats],
  );
}

/** Buy a parked cooling-off item: the server writes the expense and closes the Item together. */
export function useBuyCoolingOffItem() {
  return useInvalidatingMutation(
    (body: { itemId: string; amount?: number; currency?: "VND" | "USD" }) =>
      jmutate<{ transaction: FinanceTransactionDTO }>("/api/finance/cooling-off", "POST", body),
    (vars) => [
      ["finance"],
      qk.stats,
      ...ITEM_DEPENDENTS,
      qk.item(vars.itemId),
      ...ITEM_MUTATION_EXTRA,
    ],
  );
}

export function useDeleteFinanceTransaction() {
  return useInvalidatingMutation(
    (id: string) => jmutate<{ ok: boolean }>(`/api/finance/transactions/${id}`, "DELETE"),
    [["finance"], qk.stats],
  );
}

export function useUpdateFinanceTransaction() {
  return useInvalidatingMutation(
    ({ id, ...body }: { id: string } & Partial<CreateFinanceTransactionPayload>) =>
      jmutate<{ transaction: FinanceTransactionDTO }>(
        `/api/finance/transactions/${id}`,
        "PATCH",
        body,
      ),
    [["finance"], qk.stats],
  );
}

export function useUpsertFinanceBudget() {
  return useInvalidatingMutation(
    (body: UpsertFinanceBudgetPayload) =>
      jmutate<{ budget: FinanceBudgetDTO }>("/api/finance/budgets", "POST", body),
    [["finance"]],
  );
}

export function useDeleteFinanceBudget() {
  return useInvalidatingMutation(
    (id: string) =>
      jmutate<{ ok: boolean }>(`/api/finance/budgets?id=${encodeURIComponent(id)}`, "DELETE"),
    [["finance"]],
  );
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
      jmutate<{ installment: FinanceInstallmentItem; transactionId: string | null }>(
        `/api/finance/installments/${encodeURIComponent(id)}/pay`,
        "POST",
        body,
      ),
    onSuccess: (_d, vars) => {
      invalidateKeys(qc, [["items"], qk.item(vars.id), qk.stats, ["calendar"], ["finance"]]);
    },
    onError: () => {
      invalidateKeys(qc, [["finance"], ["items"]]);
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
  return useInvalidatingMutation(
    (body: CreateFinanceAccountPayload) =>
      jmutate<{ account: FinanceAccountDTO }>("/api/finance/accounts", "POST", body),
    [["finance"]],
  );
}

export function useUpdateFinanceAccount() {
  return useInvalidatingMutation(
    ({ id, ...body }: UpdateFinanceAccountPayload & { id: string }) =>
      jmutate<{ account: FinanceAccountDTO }>(
        `/api/finance/accounts/${encodeURIComponent(id)}`,
        "PATCH",
        body,
      ),
    [["finance"]],
  );
}

export function useDeleteFinanceAccount() {
  return useInvalidatingMutation(
    (id: string) =>
      jmutate<{ ok: boolean }>(`/api/finance/accounts/${encodeURIComponent(id)}`, "DELETE"),
    [["finance"]],
  );
}

export function useUpdateSafeToSpendSettings() {
  return useInvalidatingMutation(
    (body: UpdateSafeToSpendSettingsPayload) =>
      jmutate<PreferencesDTO>("/api/preferences", "PATCH", body),
    [["finance"]],
  );
}

// ── Google Calendar Integration ──
export function useGoogleCalendarStatus() {
  return useQuery({
    queryKey: qk.googleStatus,
    queryFn: () => jfetch<GoogleCalendarStatus>("/api/integrations/google/status"),
  });
}

export function useSyncGoogleCalendar() {
  return useInvalidatingMutation(
    () =>
      jmutate<{ pulled: number; pushed: number; deleted: number; lastSyncedAt: string }>(
        "/api/integrations/google/sync",
        "POST",
      ),
    [qk.googleStatus, ["items"], ["calendar"], qk.stats],
  );
}

export function useDisconnectGoogleCalendar() {
  return useInvalidatingMutation(
    () => jmutate<{ ok: boolean }>("/api/integrations/google/disconnect", "DELETE"),
    [qk.googleStatus, ["items"], ["calendar"]],
  );
}

// ── MCP / API Tokens ──
export function useApiTokens() {
  return useQuery({
    queryKey: qk.apiTokens,
    queryFn: () => jfetch<{ tokens: ApiTokenSummary[] }>("/api/tokens"),
  });
}

export function useCreateApiToken() {
  return useInvalidatingMutation(
    (body: { name: string; scope: ApiTokenSummary["scope"] }) =>
      jmutate<{ token: ApiTokenSummary; rawToken: string }>("/api/tokens", "POST", body),
    [qk.apiTokens],
  );
}

export function useRevokeApiToken() {
  return useInvalidatingMutation(
    (id: string) =>
      jmutate<{ token: ApiTokenSummary }>(`/api/tokens/${encodeURIComponent(id)}`, "DELETE"),
    [qk.apiTokens],
  );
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
  return useInvalidatingMutation(
    (body: CleanSlateApplyPayload) =>
      jmutate<CleanSlateApplyResponse>("/api/clean-slate", "POST", { action: "apply", ...body }),
    [...ITEM_DEPENDENTS, ["actions"]],
  );
}

export function useUndoCleanSlate() {
  return useInvalidatingMutation(
    () => jmutate<CleanSlateUndoResponse>("/api/clean-slate", "POST", { action: "undo" }),
    [...ITEM_DEPENDENTS, ["actions"]],
  );
}

export function useDismissCleanSlate() {
  return useInvalidatingMutation(
    () => jmutate<CleanSlateDismissResponse>("/api/clean-slate", "POST", { action: "dismiss" }),
    [qk.cleanSlate],
  );
}

// ── Check-In ──
export function useTodayCheckIn() {
  return useQuery({
    queryKey: qk.checkInToday,
    queryFn: () => jfetch<{ checkIn: CheckInDTO | null }>("/api/check-ins"),
  });
}

export function useRecordCheckIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { energy: number; valence: number | null }) =>
      jmutate<{ checkIn: CheckInDTO }>("/api/check-ins", "POST", body),
    onSuccess: (data) => {
      qc.setQueryData(qk.checkInToday, data);
    },
  });
}

// ── Focus Sessions ──
export function useFocusToday() {
  return useQuery({
    queryKey: qk.focusToday,
    queryFn: () => jfetch<FocusTodayDTO>("/api/focus-sessions"),
  });
}

export function useRecordFocusSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { itemId: string | null; durationMinutes: number }) =>
      jmutate<FocusTodayDTO>("/api/focus-sessions", "POST", body),
    onSuccess: (data) => {
      qc.setQueryData(qk.focusToday, data);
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
      jmutate<PreferencesDTO>("/api/preferences", "PATCH", patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: qk.preferences });
      const previous = qc.getQueryData<PreferencesDTO>(qk.preferences);
      if (previous) {
        const { aiApiKey: _ignoredApiKey, notifications, ...rest } = patch;
        const definedPatch = Object.fromEntries(
          Object.entries(rest).filter(([, value]) => value !== undefined),
        ) as Partial<PreferencesDTO>;
        qc.setQueryData<PreferencesDTO>(qk.preferences, {
          ...previous,
          ...definedPatch,
          notifications: notifications
            ? resolveNotificationPrefs({ ...previous.notifications, ...notifications })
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
