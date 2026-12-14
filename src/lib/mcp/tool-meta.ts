import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { buildManagerTools } from "@/lib/ai/tools";
import type { ApiTokenScope } from "@/lib/validators";

export type McpToolName =
  | keyof ReturnType<typeof buildManagerTools>
  | "getFinanceSummary"
  | "listPendingActions"
  | "listGoalsAndProjects";

// MCP defaults are destructive=true and openWorld=true, so every entry sets all four hints.
const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const satisfies ToolAnnotations;
const CREATE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const satisfies ToolAnnotations;
const OVERWRITE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const satisfies ToolAnnotations;
const MUTATE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const satisfies ToolAnnotations;

export const MCP_TOOL_ANNOTATIONS: Record<McpToolName, ToolAnnotations> = {
  getTodayContext: READ,
  searchItems: READ,
  findFinanceTransactions: READ,
  getSafeToSpend: READ,
  suggestNextTask: READ,
  recallLearning: READ,
  getFinanceSummary: READ,
  listPendingActions: READ,
  listGoalsAndProjects: READ,
  quickCaptureItem: CREATE,
  triageChaos: CREATE,
  logFrictionless: CREATE,
  logFinanceTransaction: CREATE,
  proposeGoalDecomposition: CREATE,
  proposeDailyTimeBlocks: CREATE,
  proposeGuiltFreeReschedule: CREATE,
  proposeBudgetUpdate: CREATE,
  saveUserMemory: OVERWRITE,
  unstickMe: OVERWRITE,
  completeTask: MUTATE,
  toggleHabit: MUTATE,
  logPractice: MUTATE,
  manageFinanceTransaction: MUTATE,
  manageSavingsGoal: MUTATE,
  manageRecurringExpense: MUTATE,
  manageInstallment: MUTATE,
  manageSafeToSpendSetup: MUTATE,
  manageCoolingOffCart: MUTATE,
  manageHabit: MUTATE,
  manageJournal: MUTATE,
  manageSymptom: MUTATE,
  manageContact: MUTATE,
  manageTask: MUTATE,
  manageReminder: MUTATE,
  manageItem: MUTATE,
  manageProject: MUTATE,
  declareBacklogBankruptcy: MUTATE,
};

export function isToolAllowed(name: McpToolName, scope: ApiTokenScope): boolean {
  return scope === "full" || MCP_TOOL_ANNOTATIONS[name].readOnlyHint === true;
}
