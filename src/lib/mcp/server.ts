import { McpServer, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { ToolExecutionOptions } from "ai";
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
  outputSchema?: StandardSchemaWithJSON;
  execute?: (input: never, options: ToolExecutionOptions<Record<string, unknown>>) => unknown;
}

function registerManagerTool(server: McpServer, name: McpToolName, managerTool: ManagerToolLike) {
  server.registerTool(
    name,
    {
      description: managerTool.description,
      inputSchema: managerTool.inputSchema,
      ...(managerTool.outputSchema ? { outputSchema: managerTool.outputSchema } : {}),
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

  // Register all core manager tools from buildManagerTools without duplicating schemas or handlers
  for (const [name, managerTool] of Object.entries(managerTools)) {
    const toolName = name as McpToolName;
    if (!isToolAllowed(toolName, opts.scope)) continue;
    registerManagerTool(server, toolName, managerTool as unknown as ManagerToolLike);
  }

  // Register 3 additional MCP-native read tools sharing query helpers with resources
  if (isToolAllowed("getFinanceSummary", opts.scope)) {
    server.registerTool(
      "getFinanceSummary",
      {
        annotations: MCP_TOOL_ANNOTATIONS.getFinanceSummary,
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
      },
      wrapJsonTool(
        ({ month }: { month?: string }): Promise<z.infer<typeof getFinanceSummaryOutputSchema>> =>
          getMonthlyFinanceSummary(month, undefined, opts.defaultCurrency, opts.timezone),
      ),
    );
  }

  if (isToolAllowed("listPendingActions", opts.scope)) {
    server.registerTool(
      "listPendingActions",
      {
        annotations: MCP_TOOL_ANNOTATIONS.listPendingActions,
        description:
          "Read-only list of HITL PendingAction rows (approval or rejection is human-only in the Life OS UI or Slack).",
        inputSchema: z.object({
          status: PENDING_STATUS_ENUM.optional(),
          limit: z.number().int().min(1).max(50).optional(),
        }),
        outputSchema: listPendingActionsOutputSchema,
      },
      wrapJsonTool(
        ({ status, limit }: { status?: "pending" | "approved" | "rejected"; limit?: number }) =>
          queryPendingActions({ status, limit }),
      ),
    );
  }

  if (isToolAllowed("listGoalsAndProjects", opts.scope)) {
    server.registerTool(
      "listGoalsAndProjects",
      {
        annotations: MCP_TOOL_ANNOTATIONS.listGoalsAndProjects,
        description:
          "List active Projects and active goal Items with counts, optionally filtered by canonical domain (life, work, growth, finance).",
        inputSchema: z.object({
          domainKey: CANONICAL_DOMAIN_ENUM.optional(),
        }),
        outputSchema: listGoalsAndProjectsOutputSchema,
      },
      wrapJsonTool(({ domainKey }: { domainKey?: DomainKey }) => queryGoalsAndProjects(domainKey)),
    );
  }

  // Register 4 MCP Resources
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

  // Register 4 MCP Prompts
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
        "2. Summarize today's scheduled time blocks, top priorities across `life`, `work`, `growth`, and `finance`, habit streaks, and any overdue items without guilt.",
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
      ]),
  );

  return server;
}
