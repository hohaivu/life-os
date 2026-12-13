// Life OS — shared constants

export const DOMAIN_KEYS = ["life", "work", "growth", "finance"] as const;

export type DomainKey = (typeof DOMAIN_KEYS)[number];

export interface DomainMeta {
  key: DomainKey;
  name: string;
  short: string;
  description: string;
  icon: string; // lucide icon name
  color: string; // hex
  accent: string;
  order: number;
}

export const DOMAINS: DomainMeta[] = [
  {
    key: "life",
    name: "Cuộc sống",
    short: "Life",
    description: "Health, routines, relationships, mindfulness, home, and personal life.",
    icon: "HeartPulse",
    color: "#f43f5e",
    accent: "rose",
    order: 0,
  },
  {
    key: "work",
    name: "Công việc",
    short: "Work",
    description: "Deep work, tasks, deliverables, meetings, and career execution.",
    icon: "Briefcase",
    color: "#f59e0b",
    accent: "amber",
    order: 1,
  },
  {
    key: "growth",
    name: "Phát triển bản thân",
    short: "Growth",
    description: "Reading list, courses, skill building, deliberate practice, and takeaways.",
    icon: "BookOpen",
    color: "#3b82f6",
    accent: "blue",
    order: 2,
  },
  {
    key: "finance",
    name: "Tài chính",
    short: "Finance",
    description: "Income, expenses, monthly budgets, subscriptions, and savings goals.",
    icon: "Wallet",
    color: "#10b981",
    accent: "emerald",
    order: 3,
  },
];

export const LEGACY_DOMAIN_REMAP: Record<string, DomainKey> = {
  mind_soul: "life",
  health: "life",
  network: "life",
  creativity: "life",
  admin: "life",
  time_action: "work",
  growth: "growth",
  wealth: "finance",
};

export const DOMAIN_MAP: Record<string, DomainMeta> = Object.fromEntries(
  DOMAINS.map((d) => [d.key, d]),
);

export const ITEM_TYPE_VALUES = [
  "task",
  "note",
  "journal",
  "habit",
  "event",
  "finance",
  "contact",
  "idea",
  "goal",
  "document",
  "bookmark",
  "milestone",
  "routine",
  "symptom",
  "medication",
  "affirmation",
  "vision",
] as const;

export type ItemType = (typeof ITEM_TYPE_VALUES)[number];

export const CORE_ITEM_TYPES = ["goal", "task", "habit", "finance", "note"] as const;

export interface ItemTypeMeta {
  type: ItemType;
  name: string;
  icon: string;
  color: string;
  hasDate?: boolean;
  completable?: boolean;
}

export const ITEM_TYPES: ItemTypeMeta[] = [
  {
    type: "task",
    name: "Task",
    icon: "CheckSquare",
    color: "#f59e0b",
    hasDate: true,
    completable: true,
  },
  { type: "note", name: "Note", icon: "StickyNote", color: "#eab308" },
  { type: "journal", name: "Journal", icon: "BookHeart", color: "#a78bfa", hasDate: true },
  { type: "habit", name: "Habit", icon: "Repeat", color: "#10b981" },
  { type: "event", name: "Event", icon: "Calendar", color: "#06b6d4", hasDate: true },
  { type: "finance", name: "Finance", icon: "Wallet", color: "#10b981", hasDate: true },
  { type: "contact", name: "Contact", icon: "User", color: "#06b6d4" },
  { type: "idea", name: "Idea", icon: "Lightbulb", color: "#ec4899" },
  { type: "goal", name: "Goal", icon: "Target", color: "#f43f5e", hasDate: true },
  { type: "document", name: "Document", icon: "FileText", color: "#71717a" },
  { type: "bookmark", name: "Bookmark", icon: "Bookmark", color: "#3b82f6" },
  {
    type: "milestone",
    name: "Milestone",
    icon: "Flag",
    color: "#f59e0b",
    hasDate: true,
    completable: true,
  },
  { type: "routine", name: "Routine", icon: "ListChecks", color: "#eab308" },
  { type: "symptom", name: "Symptom", icon: "Thermometer", color: "#f43f5e", hasDate: true },
  { type: "medication", name: "Medication", icon: "Pill", color: "#f43f5e", hasDate: true },
  { type: "affirmation", name: "Affirmation", icon: "Heart", color: "#a78bfa" },
  { type: "vision", name: "Vision", icon: "Eye", color: "#a78bfa" },
];

export const ITEM_TYPE_MAP: Record<string, ItemTypeMeta> = Object.fromEntries(
  ITEM_TYPES.map((t) => [t.type, t]),
);

export const ITEM_STATUS_VALUES = ["inbox", "active", "done", "archived", "snoozed"] as const;

export type ItemStatus = (typeof ITEM_STATUS_VALUES)[number];

export const HABIT_LEVELS = ["normal", "minimum"] as const;

export type HabitLevel = (typeof HABIT_LEVELS)[number];

/** A HabitLog level; a missing or unknown value is a normal log. */
export function toHabitLevel(value: string | null | undefined): HabitLevel {
  return value === "minimum" ? "minimum" : "normal";
}

export function isItemStatus(value: string | null | undefined): value is ItemStatus {
  return typeof value === "string" && value in STATUS_META;
}

export const STATUS_META: Record<ItemStatus, { name: string; color: string }> = {
  inbox: { name: "Inbox", color: "#71717a" },
  active: { name: "Active", color: "#10b981" },
  done: { name: "Done", color: "#3b82f6" },
  archived: { name: "Archived", color: "#71717a" },
  snoozed: { name: "Snoozed", color: "#f59e0b" },
};

export const PRIORITY_META = [
  { value: 0, name: "None", color: "#71717a" },
  { value: 1, name: "Low", color: "#3b82f6" },
  { value: 2, name: "Medium", color: "#eab308" },
  { value: 3, name: "High", color: "#f59e0b" },
  { value: 4, name: "Urgent", color: "#f43f5e" },
];

export const ENERGY_META = [
  { value: 0, name: "—", color: "#71717a" },
  { value: 1, name: "Low", color: "#3b82f6" },
  { value: 2, name: "Medium", color: "#eab308" },
  { value: 3, name: "High", color: "#f43f5e" },
];

export const REVIEW_PROMPTS = {
  daily: {
    wins: "What went well today?",
    challenges: "What didn't go as planned?",
    learnings: "What did you learn?",
    gratitude: "What are you grateful for?",
    priorities: "What's your top focus for tomorrow?",
  },
  weekly: {
    wins: "What were this week's wins?",
    challenges: "What drained you or blocked progress?",
    learnings: "What did you learn about yourself?",
    gratitude: "Who or what are you grateful for this week?",
    priorities: "What 3 things matter most next week?",
  },
};

export const RELATIONSHIP_CADENCE_DAYS: Record<string, number> = {
  "close friend": 14,
  friend: 30,
  family: 14,
  mentor: 45,
  colleague: 60,
  acquaintance: 90,
};

export const DEFAULT_CONTACT_CADENCE_DAYS = 45;
