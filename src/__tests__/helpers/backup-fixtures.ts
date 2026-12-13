import { Prisma } from "@prisma/client";

export interface BackupRouteHandlers {
  GET?: (ctx: { request: Request }) => Promise<Response>;
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

export const BACKED_UP_MODELS = [
  "domain",
  "project",
  "item",
  "link",
  "tag",
  "tagOnItem",
  "review",
  "reviewItem",
  "habitLog",
  "reminder",
  "financeAccount",
  "financeBudget",
  "financeTransaction",
  "userMemory",
  "pendingAction",
  "agentMessage",
] as const;

export const EXCLUDED_MODELS = [
  "user",
  "setting",
  "apiToken",
  "calendarSyncState",
  "qrLoginToken",
  "notificationLog",
] as const;

export type BackedUpModel = (typeof BACKED_UP_MODELS)[number];
export type ExcludedModel = (typeof EXCLUDED_MODELS)[number];

export function makePostRequest(body: unknown): Request {
  return new Request("http://localhost/api/backup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function makeFullDatabaseSnapshot() {
  const t0 = new Date("2026-12-01T08:00:00.000Z");
  const t1 = new Date("2026-12-02T09:30:00.000Z");
  const t2 = new Date("2026-12-03T12:15:00.000Z");

  return {
    domain: [
      {
        id: "dom-1",
        key: "finance",
        name: "Finance",
        description: "Money and budgets",
        icon: "Wallet",
        color: "#10b981",
        accent: "emerald",
        order: 3,
        createdAt: t0,
      },
    ],
    project: [
      {
        id: "proj-1",
        name: "Emergency Fund",
        description: "Save 6 months",
        color: "#3b82f6",
        icon: "Shield",
        domainId: "dom-1",
        status: "active",
        progress: 40,
        startDate: t0,
        targetDate: t2,
        completedAt: null,
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    item: [
      {
        id: "item-1",
        type: "task",
        title: "Pay electricity bill",
        content: "Monthly bill",
        domainId: "dom-1",
        projectId: "proj-1",
        status: "active",
        priority: 2,
        energy: 1,
        startDate: null,
        dueDate: t2,
        scheduledAt: t1,
        completedAt: null,
        durationMinutes: 15,
        timeBlockStart: null,
        timeBlockEnd: null,
        rescheduleCount: 0,
        lastSlipReason: null,
        recurrenceRule: null,
        externalEventId: null,
        externalCalendarId: null,
        externalEtag: null,
        metadata: JSON.stringify({ estimate: "15m" }),
        createdAt: t0,
        updatedAt: t1,
      },
      {
        id: "item-2",
        type: "habit",
        title: "Track expenses",
        content: null,
        domainId: "dom-1",
        projectId: null,
        status: "active",
        priority: 1,
        energy: 1,
        startDate: null,
        dueDate: null,
        scheduledAt: null,
        completedAt: null,
        durationMinutes: null,
        timeBlockStart: null,
        timeBlockEnd: null,
        rescheduleCount: 0,
        lastSlipReason: null,
        recurrenceRule: "daily",
        externalEventId: null,
        externalCalendarId: null,
        externalEtag: null,
        metadata: null,
        createdAt: t0,
        updatedAt: t0,
      },
    ],
    link: [
      {
        id: "link-1",
        fromId: "item-1",
        toId: "item-2",
        type: "related",
        note: "Track after paying",
        createdAt: t1,
      },
    ],
    tag: [{ id: "tag-1", name: "bills", color: "#f59e0b", createdAt: t0 }],
    tagOnItem: [{ itemId: "item-1", tagId: "tag-1" }],
    review: [
      {
        id: "rev-1",
        type: "daily",
        date: t1,
        status: "completed",
        weekStart: null,
        weekEnd: null,
        wins: "Cleared bills",
        challenges: null,
        learnings: "Automate utilities",
        priorities: JSON.stringify(["Stay under budget"]),
        gratitude: "Steady income",
        mood: 4,
        energy: 4,
        notes: null,
        createdAt: t1,
        updatedAt: t1,
      },
    ],
    reviewItem: [{ reviewId: "rev-1", itemId: "item-1", note: "Paid on time" }],
    habitLog: [
      { id: "hlog-1", itemId: "item-2", date: t1, value: 1, note: "Logged dinner", createdAt: t1 },
    ],
    reminder: [
      {
        id: "rem-1",
        itemId: "item-1",
        remindAt: t2,
        type: "notification",
        channel: "slack",
        sent: false,
        sentAt: null,
        createdAt: t0,
      },
    ],
    financeAccount: [
      {
        id: "acc-1",
        name: "Main Checking",
        type: "bank",
        balance: new Prisma.Decimal("15250000.50"),
        currency: "VND",
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    financeBudget: [
      {
        id: "bud-1",
        month: "2026-12",
        category: "Utilities",
        limitAmount: new Prisma.Decimal("2000000.00"),
        currency: "VND",
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    financeTransaction: [
      {
        id: "tx-1",
        kind: "expense",
        amount: new Prisma.Decimal("450000.25"),
        currency: "VND",
        category: "Utilities",
        note: "EVN December",
        occurredAt: t1,
        accountId: "acc-1",
        projectId: "proj-1",
        recurringRule: "monthly",
        createdAt: t1,
        updatedAt: t1,
      },
    ],
    userMemory: [
      {
        id: "mem-1",
        category: "preference",
        key: "preferred_currency",
        value: "VND",
        confidence: 0.95,
        createdAt: t0,
        updatedAt: t1,
      },
    ],
    pendingAction: [
      {
        id: "pa-1",
        source: "slack",
        channelRef: { channelId: "C123", threadTs: "1734000000.123" },
        actionType: "log_expense",
        summary: "Log 50k coffee",
        payload: { amount: 50000, category: "Coffee" },
        status: "pending",
        expiresAt: t2,
        resolvedAt: null,
        resolvedBy: null,
        error: null,
        createdAt: t1,
        updatedAt: t1,
      },
      {
        id: "pa-2",
        source: "web",
        channelRef: null,
        actionType: "set_budget",
        summary: "Set dining budget",
        payload: { month: "2026-12", category: "Dining", limitAmount: 3000000 },
        status: "approved",
        expiresAt: null,
        resolvedAt: t2,
        resolvedBy: "owner",
        error: null,
        createdAt: t0,
        updatedAt: t2,
      },
    ],
    agentMessage: [
      {
        id: "msg-1",
        channel: "web",
        threadId: "thread-1",
        role: "assistant",
        content: "Logged your coffee expense.",
        toolCalls: [{ name: "logFinanceTransaction", summary: "50,000 VND" }],
        createdAt: t1,
      },
      {
        id: "msg-2",
        channel: "web",
        threadId: "thread-1",
        role: "user",
        content: "Thanks!",
        toolCalls: null,
        createdAt: t2,
      },
    ],
  };
}
