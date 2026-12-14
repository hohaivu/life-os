import { McpServer, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { type ToolExecutionOptions, tool } from "ai";
import { z } from "zod";
import { listPendingActionsOutputSchema } from "@/lib/ai/output-schemas/core";
import { getFinanceSummaryOutputSchema } from "@/lib/ai/output-schemas/finance";
import { listGoalsAndProjectsOutputSchema } from "@/lib/ai/output-schemas/life";
import { buildManagerTools } from "@/lib/ai/tools";
import { DOMAINS, type DomainKey } from "@/lib/constants";
import { toIsoOrNull } from "@/lib/dates";
import { db } from "@/lib/db";
import { getMonthlyFinanceSummary } from "@/lib/services/finance";
import {
  DOMAIN_PROJECT_INCLUDE,
  PROJECT_DETAIL_INCLUDE,
  requireCanonicalDomainId,
  serializeProjectSummary,
} from "@/lib/services/life";
import { pendingActionListWhere } from "@/lib/services/pending-actions";
import { type ApiTokenScope, CANONICAL_DOMAIN_ENUM } from "@/lib/validators";
import { isToolAllowed, MCP_TOOL_ANNOTATIONS, type McpToolName } from "./tool-meta";

export interface LifeOsMcpServerOptions {
  tokenId?: string;
  defaultCurrency: "VND" | "USD";
  timezone: string;
  scope: ApiTokenScope;
}

const PENDING_STATUS_ENUM = z.enum(["pending", "approved", "rejected"]);

function formatToolJsonResult(result: unknown) {
  const content = [{ type: "text" as const, text: JSON.stringify(result, null, 2) }];
  if (result !== null && typeof result === "object" && !Array.isArray(result)) {
    return {
      content,
      structuredContent: JSON.parse(JSON.stringify(result)) as Record<string, unknown>,
    };
  }
  return { content };
}

function formatToolErrorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

function formatResourceJsonResult(uri: URL, data: unknown) {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function wrapJsonTool<TArgs>(fn: (args: TArgs) => Promise<unknown>) {
  return async (args: TArgs) => {
    try {
      return formatToolJsonResult(await fn(args));
    } catch (err) {
      return formatToolErrorResult(err);
    }
  };
}

function buildUserPromptMessage(lines: string[]) {
  return {
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: lines.join("\n"),
        },
      },
    ],
  };
}

async function queryPendingActions(
  opts: {
    status?: "pending" | "approved" | "rejected";
    limit?: number;
  } = {},
): Promise<z.infer<typeof listPendingActionsOutputSchema>> {
  const limit = opts.limit ?? 20;
  const actions = await db.pendingAction.findMany({
    where: pendingActionListWhere(opts.status),
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return {
    count: actions.length,
    note: "PendingAction approval and rejection are human-only in the Life OS web UI or Slack.",
    actions: actions.map((action) => ({
      id: action.id,
      source: action.source,
      actionType: action.actionType,
      summary: action.summary,
      payload: action.payload as z.infer<ReturnType<typeof z.json>>, // type-only: Prisma JsonObject allows undefined values that never come from the DB
      status: action.status,
      expiresAt: toIsoOrNull(action.expiresAt),
      resolvedAt: toIsoOrNull(action.resolvedAt),
      resolvedBy: action.resolvedBy,
      createdAt: toIsoOrNull(action.createdAt),
    })),
  };
}

async function queryGoalsAndProjects(
  domainKey?: DomainKey,
): Promise<z.infer<typeof listGoalsAndProjectsOutputSchema>> {
  const domainFilter =
    domainKey !== undefined ? { domainId: await requireCanonicalDomainId(domainKey) } : {};

  const [projects, goals] = await Promise.all([
    db.project.findMany({
      where: { status: "active", ...domainFilter },
      include: PROJECT_DETAIL_INCLUDE,
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    db.item.findMany({
      where: { type: "goal", status: "active", ...domainFilter },
      include: DOMAIN_PROJECT_INCLUDE,
      orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
      take: 50,
    }),
  ]);

  return {
    counts: {
      projects: projects.length,
      goals: goals.length,
    },
    projects: projects.map(serializeProjectSummary),
    goals: goals.map((goal) => ({
      id: goal.id,
      title: goal.title,
      content: goal.content,
      domain: goal.domain?.key ?? null,
      project: goal.project?.name ?? null,
      priority: goal.priority,
      dueDate: toIsoOrNull(goal.dueDate),
    })),
  };
}

async function queryDomains() {
  const rows = await db.domain.findMany({
    orderBy: { order: "asc" },
    include: {
      _count: { select: { items: true, projects: true } },
    },
  });

  if (rows.length === 0) {
    return {
      domains: DOMAINS.map((domain) => ({
        key: domain.key,
        name: domain.name,
        short: domain.short,
        description: domain.description,
        color: domain.color,
        order: domain.order,
      })),
    };
  }

  return {
    domains: rows.map((domain) => ({
      id: domain.id,
      key: domain.key,
      name: domain.name,
      description: domain.description,
      color: domain.color,
      order: domain.order,
      itemCount: domain._count?.items ?? 0,
      projectCount: domain._count?.projects ?? 0,
    })),
  };
}

interface ManagerToolLike {
  description?: string;
  inputSchema: StandardSchemaWithJSON;
  outputSchema: StandardSchemaWithJSON;
  execute?: (input: never, options: ToolExecutionOptions<Record<string, unknown>>) => unknown;
}

function registerManagerTool(server: McpServer, name: McpToolName, managerTool: ManagerToolLike) {
  server.registerTool(
    name,
    {
      description: managerTool.description,
      inputSchema: managerTool.inputSchema,
      outputSchema: managerTool.outputSchema,
      annotations: MCP_TOOL_ANNOTATIONS[name],
    },
    wrapJsonTool(async (args) => {
      if (!managerTool.execute) {
        throw new Error(`Tool "${name}" does not expose an execute handler.`);
      }
      return managerTool.execute(args as never, {
        toolCallId: `mcp:${name}`,
        messages: [],
        context: {},
      });
    }),
  );
}

function buildServerInstructions(opts: LifeOsMcpServerOptions): string {
  return [
    `Life OS MCP Server (default currency: ${opts.defaultCurrency}, timezone: ${opts.timezone}).`,
    "Life OS organizes personal life into 4 canonical domains: `life` (health, routines, relationships, home), `work` (deep work, tasks, deliverables, career), `growth` (learning, reading, skills, deliberate practice), and `finance` (income, expenses, monthly budgets, subscriptions, installments, savings goals).",
    "Supported currencies are `VND` and `USD`.",
    "For full CRUD/metadata operations across items and projects, prefer the dedicated tools: `manageHabit` (plus `toggleHabit` for check-ins/values), `manageJournal` (full content, mood, append), `manageSymptom` (severity 1-5, timestamp), `manageContact` (relationship cadence, overdue follow-ups, `log_contact`), `manageTask` (get details, update, reopen, archive), `manageReminder` (list/create/delete reminders, delivered in the morning digest), `manageItem` (goal, milestone, note, idea, bookmark: get with content, create, update, complete milestones, archive), and `manageProject` (projects: get, create, update status/progress/dates/domain; archive via status `archived`).",
    "To save a mixed brain dump (expenses, tasks, ideas, journal) in one call, split it yourself and call `triageChaos`; ask the user about every `needsConfirm` amount.",
    "When the user reports today's energy, habits done, expenses or a note, log them in one call with `logFrictionless`; only log what the user reports.",
    "To clear a stale backlog, use `declareBacklogBankruptcy`: `preview` first, ask once, then `apply`; `undo` reverts the last apply.",
    'HITL Security Rule: All `propose*` tools (`proposeGoalDecomposition`, `proposeDailyTimeBlocks`, `proposeGuiltFreeReschedule`, `proposeBudgetUpdate`) ONLY create `PendingAction` rows (`status: "pending"`) for human approval in the Life OS web UI or Slack. Never claim a proposed action has already been applied or executed; always inform the user that it is awaiting human approval.',
  ].join(" ");
}

export function createLifeOsMcpServer(opts: LifeOsMcpServerOptions): McpServer {
  const server = new McpServer(
    { name: "life-os", version: "1.0.0" },
    { instructions: buildServerInstructions(opts) },
  );

  const managerTools = buildManagerTools({
    source: "mcp",
    channelRef: opts.tokenId ? { tokenId: opts.tokenId } : null,
    createdProposals: [],
    defaultCurrency: opts.defaultCurrency,
    timezone: opts.timezone,
  });

  // 3 MCP-native read tools sharing query helpers with resources, registered like the manager tools
  const nativeTools = {
    getFinanceSummary: tool({
      description:
        "Fetch the monthly finance summary (income, expense, saving, net, fixedMonthly, budgets, subscriptions, installments, savings goals, and accounts) in VND or USD.",
      inputSchema: z.object({
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional()
          .describe("Target month in YYYY-MM format; defaults to current month"),
      }),
      outputSchema: getFinanceSummaryOutputSchema,
      execute: ({ month }): Promise<z.infer<typeof getFinanceSummaryOutputSchema>> =>
        getMonthlyFinanceSummary(month, undefined, opts.defaultCurrency, opts.timezone),
    }),
    listPendingActions: tool({
      description:
        "Read-only list of HITL PendingAction rows (approval or rejection is human-only in the Life OS UI or Slack).",
      inputSchema: z.object({
        status: PENDING_STATUS_ENUM.optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: listPendingActionsOutputSchema,
      execute: ({ status, limit }) => queryPendingActions({ status, limit }),
    }),
    listGoalsAndProjects: tool({
      description:
        "List active Projects and active goal Items with counts, optionally filtered by canonical domain (life, work, growth, finance).",
      inputSchema: z.object({
        domainKey: CANONICAL_DOMAIN_ENUM.optional(),
      }),
      outputSchema: listGoalsAndProjectsOutputSchema,
      execute: ({ domainKey }) => queryGoalsAndProjects(domainKey),
    }),
  };

  for (const [name, managerTool] of Object.entries({ ...managerTools, ...nativeTools })) {
    const toolName = name as McpToolName;
    if (!isToolAllowed(toolName, opts.scope)) continue;
    registerManagerTool(server, toolName, managerTool as unknown as ManagerToolLike);
  }

  // Register 6 MCP Resources
  server.registerResource(
    "today-context",
    "lifeos://context/today",
    {
      title: "Today's Life OS Context",
      description:
        "Today's active tasks, scheduled time blocks, overdue tasks, habits, active projects, finance summary, and user memories.",
      mimeType: "application/json",
    },
    async (uri) => {
      const executeToday = managerTools.getTodayContext.execute;
      if (!executeToday) {
        throw new Error("getTodayContext tool handler is unavailable.");
      }
      const data = await executeToday(
        {},
        {
          toolCallId: "resource:context/today",
          messages: [],
          context: {},
        },
      );
      return formatResourceJsonResult(uri, data);
    },
  );

  server.registerResource(
    "finance-summary",
    "lifeos://finance/summary",
    {
      title: "Monthly Finance Summary",
      description:
        "Current month's income, expenses, savings, fixed monthly total, category budgets, subscriptions, installments, savings goals, and accounts.",
      mimeType: "application/json",
    },
    async (uri) =>
      formatResourceJsonResult(
        uri,
        await getMonthlyFinanceSummary(undefined, undefined, opts.defaultCurrency, opts.timezone),
      ),
  );

  server.registerResource(
    "pending-actions",
    "lifeos://actions/pending",
    {
      title: "Pending HITL Actions",
      description: "PendingAction proposals currently awaiting human approval in Life OS.",
      mimeType: "application/json",
    },
    async (uri) => formatResourceJsonResult(uri, await queryPendingActions({ status: "pending" })),
  );

  server.registerResource(
    "domains",
    "lifeos://domains",
    {
      title: "Life OS Canonical Domains",
      description:
        "Canonical Life OS domains (life, work, growth, finance) with item and project counts.",
      mimeType: "application/json",
    },
    async (uri) => formatResourceJsonResult(uri, await queryDomains()),
  );

  server.registerResource(
    "now-context",
    "lifeos://context/now",
    {
      title: "What To Do Now",
      description:
        "Current time, timezone, one main task and one light option, free minutes until the next calendar event, and that event.",
      mimeType: "application/json",
    },
    async (uri) => {
      const executeSuggest = managerTools.suggestNextTask.execute;
      if (!executeSuggest) {
        throw new Error("suggestNextTask tool handler is unavailable.");
      }
      const suggestion = await executeSuggest(
        {},
        {
          toolCallId: "resource:context/now",
          messages: [],
          context: {},
        },
      );
      return formatResourceJsonResult(uri, {
        now: new Date().toISOString(),
        timezone: opts.timezone,
        ...suggestion,
      });
    },
  );

  server.registerResource(
    "north-star",
    "lifeos://goals/north-star",
    {
      title: "North-Star Goals",
      description:
        "Top 3 active goals by priority and the active projects in those goals' domains.",
      mimeType: "application/json",
    },
    async (uri) => {
      const { goals, projects } = await queryGoalsAndProjects();
      const topGoals = goals.slice(0, 3);
      const goalDomains = new Set(topGoals.map((goal) => goal.domain).filter(Boolean));
      return formatResourceJsonResult(uri, {
        goals: topGoals,
        projects: projects.filter((project) => goalDomains.has(project.domain)),
      });
    },
  );

  // Register 7 MCP Prompts
  server.registerPrompt(
    "morning_briefing",
    {
      title: "Morning Briefing",
      description:
        "Generate a calm, prioritized morning briefing and realistic time-block plan for today.",
    },
    () =>
      buildUserPromptMessage([
        "Prepare my Life OS morning briefing for today.",
        "1. Call `getTodayContext` (or read `lifeos://context/today`) and `listPendingActions`.",
        "2. Summarize today's scheduled time blocks, top priorities across `life`, `work`, `growth`, and `finance`, habit momentum, and any overdue items without guilt.",
        "3. Suggest 1-3 realistic 15-30 minute focus blocks with buffer time. If you propose schedule changes, call `proposeDailyTimeBlocks` or `proposeGuiltFreeReschedule` and clearly state that the proposal awaits human approval.",
      ]),
  );

  server.registerPrompt(
    "evening_checkin",
    {
      title: "Evening Check-in",
      description:
        "Guide a gentle end-of-day reflection, habit check, and guilt-free rollover for unfinished tasks.",
    },
    () =>
      buildUserPromptMessage([
        "Guide me through an evening check-in in Life OS.",
        "1. Call `getTodayContext` and `getFinanceSummary` to review today's tasks, habits, and spending.",
        "2. Celebrate completed work and check which habits were done today (offer `toggleHabit` or `completeTask` if I confirm).",
        "3. For any unfinished or overdue tasks, ask lightly what got in the way and use `proposeGuiltFreeReschedule` if needed — reminding me that proposals require my approval in Life OS.",
      ]),
  );

  server.registerPrompt(
    "goal_breakdown",
    {
      title: "Goal Breakdown",
      description:
        "Decompose a goal into a Life OS project with small, 15-30 minute actionable steps.",
      argsSchema: z.object({
        goal: z.string().min(1).describe("The goal to break down into small steps"),
      }),
    },
    ({ goal }) =>
      buildUserPromptMessage([
        `Break down this goal into realistic 15-30 minute steps in Life OS: "${goal}"`,
        "1. First check `listGoalsAndProjects` and `getTodayContext` so the plan fits my existing commitments and canonical domains (`life`, `work`, `growth`, `finance`).",
        "2. Call `proposeGoalDecomposition` with concrete, low-friction tasks (15-30 minutes each).",
        "3. Remember the HITL rule: `proposeGoalDecomposition` creates a PendingAction for human approval; do not claim the project or tasks have already been created.",
      ]),
  );

  server.registerPrompt(
    "procrastination_rescue",
    {
      title: "Procrastination Rescue",
      description:
        "Help start a task you keep putting off by diagnosing the obstacle and picking one tiny first step.",
      argsSchema: z.object({
        task: z.string().min(1).describe("The task title or keyword you feel stuck on"),
      }),
    },
    ({ task }) =>
      buildUserPromptMessage([
        `Help me start this task I have been putting off: "${task}"`,
        `1. Call \`unstickMe\` with \`query: "${task}"\` (or \`itemId\` if known) without guessing a \`reason\` first.`,
        "2. Ask at most one short question using the options returned (never ask why I was away, and never mention days-late or total backlog counts).",
        "3. Once I share the obstacle, call `unstickMe` again with the matching `reason` and return one tiny first step with its timebox. Never archive or reschedule without confirmation.",
        '4. Then offer one If–Then sentence from the returned `ifThen` ("Sau khi <daily cue>, mình <tiny step>"), filling the cue from my routine. Do not save it or set a reminder.',
      ]),
  );

  server.registerPrompt(
    "weekly_retrospective",
    {
      title: "Weekly Retrospective",
      description:
        "Look back at the last 7 days: name wins first, then suggest at most 3 small changes for next week.",
    },
    () =>
      buildUserPromptMessage([
        "Guide me through a gentle retrospective of the last 7 days in Life OS.",
        "1. Read the week with `getTodayContext`, `manageJournal` (action `list` with `dateFrom`/`dateTo` covering the last 7 days), `manageHabit` (action `list`), and `getFinanceSummary`.",
        "2. Name my wins first: finished tasks, habit streaks, journal moments, and spending that stayed on plan.",
        "3. No guilt: never mention days-late or total backlog counts, and never ask why I missed something.",
        "4. Suggest at most 3 small, concrete changes for next week.",
        "5. Only after I agree with an insight, save it with `saveUserMemory`.",
      ]),
  );

  server.registerPrompt(
    "soft_decline_or_catchup",
    {
      title: "Soft Decline or Catch-up",
      description:
        "Draft one short, warm Vietnamese message to softly decline or propose a catch-up with a person. Never sends anything.",
      argsSchema: z.object({
        person: z.string().min(1).describe("The person to message"),
        situation: z
          .string()
          .optional()
          .describe("Optional context, e.g. an invitation to decline or a promise running late"),
      }),
    },
    ({ person, situation }) =>
      buildUserPromptMessage([
        `Help me write to ${person}${situation ? ` about: "${situation}"` : ""}.`,
        `1. Call \`manageContact\` (action \`list\`) to see my relationship cadence and any overdue follow-up with ${person}, and \`searchItems\` for tasks I promised to ${person}.`,
        "2. Draft exactly one short, warm Vietnamese message with the right pronouns and no over-apology. It either declines softly or proposes a catch-up, whichever fits.",
        "3. Never send anything yourself; I send it.",
        "4. After I say I sent it, offer to record it with `manageContact` action `log_contact`.",
      ]),
  );

  server.registerPrompt(
    "inbox_bankruptcy",
    {
      title: "Inbox Bankruptcy",
      description:
        "Give a stale backlog a clean slate: preview what would be snoozed, cleared and expired, ask once, then apply with undo available.",
    },
    () =>
      buildUserPromptMessage([
        "Help me give my Life OS backlog a clean slate.",
        '1. Call `declareBacklogBankruptcy` with `action: "preview"`.',
        "2. In one or two warm, face-saving lines, say what would be snoozed, what due dates would be cleared, and which stale proposals would expire. Never mention days late or backlog totals as blame. Obligations and recurring tasks stay as they are.",
        "3. Ask me once whether to go ahead. If nothing would change, say so and stop.",
        '4. If I say yes, call `declareBacklogBankruptcy` with `action: "apply"`, then tell me `undo` is available if I change my mind.',
      ]),
  );

  return server;
}
