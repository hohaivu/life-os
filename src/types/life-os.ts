import type {
  Domain,
  HabitLog,
  Item,
  Link,
  Project,
  Review,
  Tag,
  FinanceTransaction,
  FinanceAccount,
  FinanceBudget,
} from "@prisma/client";
import type { DomainKey, ItemStatus, ItemType, ItemTypeMeta } from "@/lib/constants";
import type { NextTaskCandidate, TaskIntensity } from "@/lib/services/next-task";
import type { NotificationPrefs } from "@/lib/notification-policy";
import type { SlackChannelRef } from "@/lib/services/pending-actions";
import type { BackupPayloadInput } from "@/lib/backup-schema";
import type { CommitmentState, FinanceAccountType } from "@/lib/validators";

export type { CommitmentState, DomainKey, ItemType, ItemStatus, ItemTypeMeta };
export type BackupPayload = BackupPayloadInput;

export type JsonPrimitive = string | number | boolean | null;
export type JsonObject = { [key: string]: JsonValue };
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];

export interface JournalDraft {
  title?: string;
  content?: string;
  domainId?: string;
  projectId?: string;
  mood?: number;
}

/**
 * Recursively converts Date fields to ISO strings for JSON-serialized API DTOs.
 */
export type Serialized<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Array<Serialized<U>>
    : T extends object
      ? { [K in keyof T]: Serialized<T[K]> }
      : T;

export type ProjectStatus = "active" | "paused" | "completed" | "archived";
export type ReviewType = "daily" | "weekly" | "monthly";
export type ReviewStatus = "pending" | "in_progress" | "completed";
export type LinkType = "related" | "blocks" | "parent" | "subtask" | "references" | "depends-on";
export type CalendarDateField = "due" | "scheduled" | "start";
export type CurrencyCode = "VND" | "USD";
export type RecurringRule = "one-time" | "daily" | "weekly" | "monthly" | "yearly";
export type CsvExportType =
  | "finance"
  | "reviews"
  | "items"
  | "transactions"
  | "accounts"
  | "budgets"
  | "memories"
  | "actions";

// ── Segregated Domain Metadata Interfaces ───────────────────────────────────

export interface TaskMetadata {
  estimate?: string;
}

export interface HabitMetadata {
  cadence?: string;
  target?: number;
  unit?: string;
  streak?: number;
  consistency7d?: number;
}

export interface FinanceMetadata {
  kind?: string;
  amount?: number;
  target?: number;
  currency?: string;
  recurring?: string;
  subscription?: boolean;
  current?: number;
  total?: number;
  months?: number;
  paidCount?: number;
  provider?: string | null;
  category?: string;
}

export interface BookmarkMetadata {
  author?: string;
  medium?: string;
  status?: string;
  rating?: number;
  currentPage?: number;
  totalPages?: number;
  url?: string;
}

export interface ContactMetadata {
  relationship?: string;
  birthday?: string;
  lastContact?: string;
}

export interface SymptomMetadata {
  severity?: number;
}

export interface MedicationMetadata {
  dose?: string;
  frequency?: string;
}

export interface GoalMetadata {
  measure?: string;
}

export interface DocumentMetadata {
  category?: string;
}

export interface EventMetadata {
  location?: string;
  contactId?: string;
}

export interface JournalMetadata {
  mood?: number;
}

export interface ItemMetadata
  extends
    TaskMetadata,
    HabitMetadata,
    FinanceMetadata,
    BookmarkMetadata,
    ContactMetadata,
    SymptomMetadata,
    MedicationMetadata,
    GoalMetadata,
    DocumentMetadata,
    EventMetadata,
    JournalMetadata {}

// ── Core Domain DTOs ────────────────────────────────────────────────────────

export type DomainDTO = Serialized<Domain>;

export interface TagDTO extends Serialized<Tag> {
  _count?: { items: number };
}

export interface TagOnItemDTO {
  itemId: string;
  tagId: string;
  tag: TagDTO;
}

export interface ProjectDTO extends Serialized<Project> {
  domain?: DomainDTO | null;
  _count?: { items: number };
}

export type ProjectSummaryDTO = Pick<ProjectDTO, "id" | "name" | "color">;

export type HabitLogDTO = Serialized<HabitLog>;

export interface LinkDTO extends Serialized<Link> {
  to?: ItemDTO;
  from?: ItemDTO;
}

export interface ItemDTO extends Omit<Serialized<Item>, "metadata"> {
  metadata: ItemMetadata | null;
  domain?: DomainDTO | null;
  project?: ProjectSummaryDTO | null;
  tags?: TagOnItemDTO[];
}

export interface ItemDetailDTO extends Omit<ItemDTO, "project"> {
  project: ProjectDTO | null;
  linksFrom: Array<LinkDTO & { to: ItemDTO }>;
  linksTo: Array<LinkDTO & { from: ItemDTO }>;
  habitLogs: HabitLogDTO[];
}

export interface CalendarItemDTO extends ItemDTO {
  _dateField: CalendarDateField;
}

export interface CalendarResponse {
  from: string;
  to: string;
  days: Record<string, CalendarItemDTO[]>;
  items: ItemDTO[];
}

export interface ProjectWithStatsDTO extends ProjectDTO {
  itemCount: number;
  taskTotal: number;
  taskDone: number;
  taskActive: number;
  upcomingDue: number;
}

export interface ProjectDetailResponse {
  project: ProjectDTO;
  items: ItemDTO[];
  byType: Record<string, ItemDTO[]>;
  stats: {
    total: number;
    tasksDone: number;
    tasksActive: number;
    income: number;
    expense: number;
    net: number;
  };
}

export type RawReviewDTO = Serialized<Review>;

export interface ReviewDTO extends Omit<Serialized<Review>, "priorities"> {
  priorities: string[] | null;
}

export interface DashboardStatsDTO {
  inboxCount: number;
  tasksToday: number;
  tasksOverdue: number;
  tasksWeek: number;
  activeProjects: number;
  completedToday: number;
  byDomain: Array<{
    domain?: string;
    name?: string;
    color?: string;
    count: number;
  }>;
  byType: Array<{
    type: string;
    count: number;
  }>;
  habitStats: Array<{
    id: string;
    title: string;
    target?: number;
    unit?: string;
    doneThisWeek: number;
    streak: number;
  }>;
  lastReview: RawReviewDTO | null;
  reviewCount: number;
  week: {
    income: number;
    expense: number;
  };
}

export interface InsightsResponse {
  moodTrend: Array<{
    date: string;
    mood: number;
    energy: number;
    type: string;
  }>;
  habitMatrix: Array<{
    id: string;
    title: string;
    target?: number;
    unit?: string;
    streak: number;
    consistency: number;
    days: Array<{ date: string; done: boolean }>;
  }>;
  finance: {
    income: number;
    expenses: number;
    net: number;
    subscriptions: number;
    savingsGoals: Array<{ title: string; target: number; current: number }>;
  };
  dailyActivity: Array<{
    date: string;
    created: number;
    completed: number;
  }>;
  projectHealth: Array<{
    id: string;
    name: string;
    color: string;
    icon: string | null;
    progress: number;
    done: number;
    total: number;
    overdue: number;
    targetDate: string | null;
  }>;
  reviewCount: number;
}

export interface GraphNode {
  id: string;
  kind: "item" | "project";
  type: string;
  title: string;
  status: string;
  color: string;
  domainId: string | null;
  projectId?: string | null;
  projectName?: string;
  projectColor?: string;
  priority?: number;
  progress?: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: string;
  kind: "link" | "project";
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface OnThisDayResponse {
  journals: ItemDTO[];
  reviews: ReviewDTO[];
  completed: ItemDTO[];
  yearsAgo: number;
}

export interface SearchResponse {
  items: ItemDTO[];
  projects: ProjectDTO[];
  tags: TagDTO[];
}

export interface PreferencesDTO {
  aiEnabled: boolean;
  aiSmartInbox: boolean;
  aiProvider: "google" | "openai" | "anthropic" | "openai-compatible" | "z-ai-sdk" | "custom";
  aiBaseUrl: string;
  aiModel: string;
  qrLoginEnabled: boolean;
  notificationsEnabled: boolean;
  notifications: NotificationPrefs;
  currency: CurrencyCode;
  timezone: string;
  paydayDayOfMonth: number | null;
  essentialsPerDay: number;
  minimumBuffer: number;
  hasApiKey: boolean;
}

export interface SmartInboxSuggestion {
  itemId: string;
  title: string;
  suggestedType: string;
  suggestedDomainKey: string;
  suggestedDomainId: string | null;
  suggestedProjectId: string | null;
  reason: string;
}

export interface SmartInboxResponse {
  suggestions: SmartInboxSuggestion[];
  count?: number;
  message?: string;
  error?: string;
  raw?: string;
}

// ── Auth DTOs ───────────────────────────────────────────────────────────────

export interface SessionResponse {
  authenticated: boolean;
  twoFactorVerified?: boolean;
  email?: string;
  userId?: string;
}

export interface TwoFAStatusResponse {
  enabled: boolean;
  name: string | null;
  email: string;
  error?: string;
}

export interface Setup2FAResponse {
  secret?: string;
  otpauthUrl?: string;
  manualEntry?: string;
  success?: boolean;
  message?: string;
  error?: string;
}

export interface QrLoginGenerateResponse {
  token?: string;
  qrUrl?: string;
  authenticated?: boolean;
  email?: string;
  error?: string;
}

export interface QrLoginPollResponse {
  confirmed?: boolean;
  waiting?: boolean;
  expired?: boolean;
  email?: string;
  error?: string;
}

// ── Finance & HITL DTOs ─────────────────────────────────────────────────────

export interface FinanceAccountSummaryDTO {
  id: string;
  name: string;
  type: string;
  currency: string;
}

export interface FinanceTransactionDTO extends Omit<Serialized<FinanceTransaction>, "amount"> {
  amount: number;
  account?: FinanceAccountSummaryDTO | null;
}

export interface FinanceAccountDTO extends Omit<Serialized<FinanceAccount>, "balance"> {
  balance: number;
}

export interface FinanceBudgetDTO extends Omit<Serialized<FinanceBudget>, "limitAmount"> {
  limitAmount: number;
}

export interface FinanceBudgetItem {
  id: string;
  category: string;
  limitAmount: number;
  spent: number;
  remaining: number;
  percent: number;
}

export interface FinanceSubscriptionItem {
  id: string;
  title: string;
  category: string;
  amount: number;
  currency: string;
  recurringRule: string;
  monthlyEquivalent: number;
  dueDate: string | null;
}

export interface FinanceInstallmentItem {
  id: string;
  title: string;
  provider: string | null;
  total: number;
  months: number;
  paidCount: number;
  remainingCount: number;
  monthlyAmount: number;
  remainingAmount: number;
  fee: number;
  obligationTotal: number;
  currency: string;
  startDate: string | null;
  dueDate: string | null;
}

export type SafeToSpendStatus = "ok" | "short" | "needs_setup";
export type SafeToSpendMissingField = "payday" | "accounts";

export interface SafeToSpendSettings {
  paydayDayOfMonth: number | null;
  essentialsPerDay: number;
  minimumBuffer: number;
}

export interface SafeToSpendSubscriptionItem {
  id: string;
  title: string;
  category: string;
  amount: number;
  recurringRule: string;
  occurrences: number;
  dueBeforePayday: number;
  nextDueDate: string | null;
}

export interface SafeToSpendInstallmentItem {
  id: string;
  title: string;
  provider: string | null;
  monthlyAmount: number;
  periodsDue: number;
  dueBeforePayday: number;
  obligationTotal: number;
  fee: number;
  remainingAmount: number;
  months: number;
}

export interface SafeToSpendResult {
  status: SafeToSpendStatus;
  missing: SafeToSpendMissingField[];
  currency: string;
  today: string;
  nextPayday: string | null;
  daysUntilPayday: number | null;
  available: {
    accountsTotal: number;
    sinceUpdateNet: number;
    total: number;
    anchor: string | null;
  };
  commitments: {
    subscriptions: SafeToSpendSubscriptionItem[];
    installments: SafeToSpendInstallmentItem[];
    total: number;
  };
  essentials: {
    perDay: number;
    total: number;
  };
  minimumBuffer: number;
  safeToSpend: number | null;
  perDay: number | null;
  purchaseAmount: number | null;
  afterPurchase: number | null;
  settings: SafeToSpendSettings;
  skipped: {
    otherCurrencyAccounts: number;
    otherCurrencyTransactions: number;
    otherCurrencySubscriptions: number;
    otherCurrencyInstallments: number;
    undatedSubscriptions: number;
  };
}

export interface FinanceSavingsGoal {
  id: string;
  title: string;
  target: number;
  current: number;
  currency: string;
}

export interface FinanceSummaryDTO {
  month: string;
  currency: string;
  totals: {
    income: number;
    expense: number;
    saving: number;
    net: number;
    fixedMonthly: number;
  };
  budgets: FinanceBudgetItem[];
  subscriptions: FinanceSubscriptionItem[];
  installments: FinanceInstallmentItem[];
  transactions: FinanceTransactionDTO[];
  savingsGoals: FinanceSavingsGoal[];
  accounts: FinanceAccountDTO[];
}

export interface PendingActionPayloadEntry {
  id?: string;
  itemId?: string;
  title?: string;
  name?: string;
  summary?: string;
  content?: string | null;
  type?: string;
  status?: string;
  domainKey?: string;
  domainId?: string | null;
  projectId?: string | null;
  priority?: number;
  energy?: number;
  timeBlockStart?: string | null;
  timeBlockEnd?: string | null;
  start?: string | null;
  end?: string | null;
  scheduledAt?: string | null;
  dueDate?: string | null;
  newDueDate?: string | null;
  currentDueDate?: string | null;
  hardDeadline?: boolean;
  promisedTo?: string | null;
  durationMinutes?: number | null;
  lastSlipReason?: string | null;
  month?: string;
  category?: string;
  limitAmount?: number;
  currency?: string;
}

export interface PendingActionPayload {
  title?: string;
  goalTitle?: string;
  projectName?: string;
  description?: string | null;
  content?: string | null;
  domainKey?: string;
  domain?: string;
  domainId?: string | null;
  projectId?: string | null;
  status?: string;
  priority?: number;
  energy?: number;
  date?: string | null;
  targetDate?: string | null;
  dueDate?: string | null;
  scheduledAt?: string | null;
  startDate?: string | null;
  timeBlockStart?: string | null;
  timeBlockEnd?: string | null;
  durationMinutes?: number | null;
  itemId?: string;
  kind?: string;
  amount?: number;
  limitAmount?: number;
  currency?: CurrencyCode | string;
  category?: string;
  note?: string;
  month?: string;
  occurredAt?: string | null;
  recurringRule?: string | null;
  reason?: string;
  slipReason?: string;
  wins?: string | null;
  challenges?: string | null;
  learnings?: string | null;
  gratitude?: string | null;
  notes?: string | null;
  priorities?: string[] | string | null;
  mood?: number | null;
  energyLevel?: number | null;
  blocks?: Array<PendingActionPayloadEntry | string>;
  timeBlocks?: Array<PendingActionPayloadEntry | string>;
  schedule?: Array<PendingActionPayloadEntry | string>;
  tasks?: Array<PendingActionPayloadEntry | string>;
  steps?: Array<PendingActionPayloadEntry | string>;
  items?: Array<PendingActionPayloadEntry | string>;
  subtasks?: Array<PendingActionPayloadEntry | string>;
  updates?: Array<PendingActionPayloadEntry | string>;
  budgets?: PendingActionPayloadEntry[];
}

export type PendingActionServerExecutionResult =
  | { project: Project; items: Item[] }
  | { updatedItems: Item[] }
  | { rescheduledItems: Item[] }
  | { budget: FinanceBudget }
  | { budgets: FinanceBudget[] }
  | { items: Item[] }
  | null;

export type PendingActionExecutionResult =
  | { project: ProjectDTO; items: Serialized<Item>[] }
  | { updatedItems: Serialized<Item>[] }
  | { rescheduledItems: Serialized<Item>[] }
  | { budget: FinanceBudgetDTO | Serialized<FinanceBudget> }
  | { budgets: Array<FinanceBudgetDTO | Serialized<FinanceBudget>> }
  | { items: Serialized<Item>[] }
  | null;

export interface PendingActionItem {
  id: string;
  source: string;
  channelRef?: SlackChannelRef | null;
  actionType: string;
  summary: string;
  payload: PendingActionPayload;
  status: string;
  expiresAt?: string | null;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  error?: string | null;
  createdAt: string;
  updatedAt?: string;
}

// ── Agent, Integration & Token DTOs ─────────────────────────────────────────

export interface AgentToolCall {
  name: string;
  summary?: string;
}

export interface AgentMessageItem {
  id: string;
  channel: string;
  threadId: string;
  role: "user" | "assistant" | string;
  content: string;
  toolCalls?: AgentToolCall[] | null;
  createdAt: string;
}

export interface SlackStatus {
  configured: boolean;
  hasBotToken: boolean;
  hasSigningSecret: boolean;
  hasAllowedUser: boolean;
  eventsUrl: string;
  interactionsUrl: string;
}

export interface GoogleCalendarStatus {
  configured: boolean;
  connected: boolean;
  calendarId: string | null;
  lastSyncedAt: string | null;
  enabled: boolean;
}

export interface ApiTokenSummary {
  id: string;
  name: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface HabitToggleResponse {
  logged: boolean;
  log?: HabitLogDTO;
}

export interface DeleteResponse {
  deleted: boolean;
}

// ── Client Mutation Payloads ────────────────────────────────────────────────

export interface CreateItemPayload {
  type: ItemType;
  title: string;
  content?: string | null;
  domainId?: string | null;
  projectId?: string | null;
  status?: ItemStatus;
  commitment?: CommitmentState;
  hardDeadline?: boolean;
  promisedTo?: string | null;
  priority?: number;
  energy?: number;
  startDate?: string | Date | null;
  dueDate?: string | Date | null;
  scheduledAt?: string | Date | null;
  completedAt?: string | Date | null;
  durationMinutes?: number | null;
  timeBlockStart?: string | Date | null;
  timeBlockEnd?: string | Date | null;
  rescheduleCount?: number;
  lastSlipReason?: string | null;
  recurrenceRule?: string | null;
  metadata?: ItemMetadata | string | null;
  tagNames?: string[];
}

export type UpdateItemPayload = Partial<CreateItemPayload>;

export interface QuickCapturePayload {
  title?: string;
  text?: string;
  type?: ItemType;
  commitment?: CommitmentState;
  content?: string | null;
  domainId?: string | null;
  projectId?: string | null;
  metadata?: ItemMetadata | string | null;
}

export interface CreateProjectPayload {
  name: string;
  description?: string | null;
  color?: string;
  icon?: string | null;
  domainId?: string | null;
  status?: ProjectStatus;
  progress?: number;
  startDate?: string | Date | null;
  targetDate?: string | Date | null;
  completedAt?: string | Date | null;
}

export type UpdateProjectPayload = Partial<CreateProjectPayload>;

export interface CreateReviewPayload {
  type: ReviewType;
  date?: string | Date;
  status?: ReviewStatus;
  weekStart?: string | Date | null;
  weekEnd?: string | Date | null;
  wins?: string | null;
  challenges?: string | null;
  learnings?: string | null;
  priorities?: string[] | string | null;
  gratitude?: string | null;
  mood?: number | null;
  energy?: number | null;
  notes?: string | null;
}

export type UpdateReviewPayload = Partial<CreateReviewPayload>;

export interface CreateLinkPayload {
  fromId: string;
  toId: string;
  type?: LinkType;
  note?: string | null;
}

export interface CreateFinanceTransactionPayload {
  kind: "income" | "expense" | "transfer" | "saving";
  amount: number;
  currency?: CurrencyCode;
  category: string;
  note?: string;
  occurredAt?: string;
  accountId?: string | null;
  projectId?: string | null;
  recurringRule?: RecurringRule;
}

export type UpdateFinanceTransactionPayload = Partial<CreateFinanceTransactionPayload>;

export interface UpsertFinanceBudgetPayload {
  month: string;
  category: string;
  limitAmount: number;
  currency?: CurrencyCode;
}

export interface CreateFinanceAccountPayload {
  name: string;
  type: FinanceAccountType;
  balance?: number;
  currency?: CurrencyCode;
}

export type UpdateFinanceAccountPayload = Partial<CreateFinanceAccountPayload>;

export interface UpdateSafeToSpendSettingsPayload {
  paydayDayOfMonth?: number | null;
  essentialsPerDay?: number;
  minimumBuffer?: number;
}

// ── Next Task & Clean Slate DTOs ────────────────────────────────────────────

export interface NextTaskItemDTO extends Omit<Serialized<NextTaskCandidate>, "domain"> {
  domain: string | null;
}

export interface NextTaskResponse {
  main: NextTaskItemDTO | null;
  light: NextTaskItemDTO | null;
  intensity: TaskIntensity;
}

export interface CleanSlateItemDTO {
  id: string;
  title: string;
  dueDate: string | null;
  updatedAt: string;
}

export interface CleanSlateKeepItemDTO {
  id: string;
  title: string;
  dueDate: string | null;
  hardDeadline: boolean;
  promisedTo: string | null;
}

export interface CleanSlateActionDTO {
  id: string;
  summary: string;
  actionType: string;
  createdAt: string;
  expiresAt: string | null;
}

export interface CleanSlatePreviewDTO {
  offer: boolean;
  awayDays: number;
  snooze: CleanSlateItemDTO[];
  clearDate: CleanSlateItemDTO[];
  expireActions: CleanSlateActionDTO[];
  keep: CleanSlateKeepItemDTO[];
}

export interface CleanSlateApplyPayload {
  snooze: string[];
  clearDate: string[];
  expireActions: string[];
}

export interface CleanSlateApplyResponse {
  applied: boolean;
  snoozedCount: number;
  clearedDateCount: number;
  expiredActionsCount: number;
}

export interface CleanSlateUndoResponse {
  undone: boolean;
  restoredItems: number;
  restoredActions: number;
}

export interface CleanSlateDismissResponse {
  dismissedAt: string;
}
