import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { bad, getSearchParams, parseJsonObject, parseStringArray } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { toUtcDateInput } from "@/lib/dates";
import type { CsvExportType, FinanceMetadata } from "@/types/life-os";

function csvEscape(v: string | number | boolean | null | undefined): string {
  if (v == null) return "";
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCSV(rows: (string | number)[][], headers: string[]): string {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) lines.push(row.map(csvEscape).join(","));
  return lines.join("\n");
}

function toIsoTimestamp(d: Date | string | null | undefined): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function csvResponse(name: string, headers: string[], rows: (string | number)[][]): Response {
  const csv = toCSV(rows, headers);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="lifeos-${name}-${toUtcDateInput(new Date())}.csv"`,
    },
  });
}

const EXPORT_HANDLERS: Record<CsvExportType, () => Promise<Response>> = {
  finance: async () => {
    const items = await db.item.findMany({
      where: { type: "finance" },
      orderBy: { dueDate: "asc" },
      include: { domain: true, project: { select: { name: true } } },
    });
    const rows = items.map((it) => {
      const meta = parseJsonObject<FinanceMetadata>(it.metadata);
      return [
        it.title,
        meta?.kind || "",
        meta?.amount || "",
        meta?.recurring || "one-time",
        toUtcDateInput(it.dueDate),
        it.status,
        it.domain?.name || "",
        it.project?.name || "",
      ];
    });
    return csvResponse(
      "finances",
      ["Title", "Kind", "Amount", "Recurrence", "Date", "Status", "Domain", "Project"],
      rows,
    );
  },

  reviews: async () => {
    const reviews = await db.review.findMany({ orderBy: { date: "desc" } });
    const rows = reviews.map((r) => [
      r.type,
      toUtcDateInput(r.date),
      r.mood || "",
      r.energy || "",
      r.wins || "",
      r.challenges || "",
      r.learnings || "",
      r.gratitude || "",
      (parseStringArray(r.priorities) ?? []).join(" | "),
      r.notes || "",
    ]);
    return csvResponse(
      "reviews",
      [
        "Type",
        "Date",
        "Mood",
        "Energy",
        "Wins",
        "Challenges",
        "Learnings",
        "Gratitude",
        "Priorities",
        "Notes",
      ],
      rows,
    );
  },

  items: async () => {
    const items = await db.item.findMany({
      orderBy: { createdAt: "desc" },
      include: { domain: true, project: { select: { name: true } } },
      take: 1000,
    });
    const rows = items.map((it) => [
      it.type,
      it.title,
      it.status,
      it.priority,
      it.domain?.name || "",
      it.project?.name || "",
      toUtcDateInput(it.dueDate),
      toUtcDateInput(it.completedAt),
      (it.content || "").replace(/\n/g, " ").slice(0, 200),
    ]);
    return csvResponse(
      "items",
      [
        "Type",
        "Title",
        "Status",
        "Priority",
        "Domain",
        "Project",
        "DueDate",
        "CompletedDate",
        "Content",
      ],
      rows,
    );
  },

  transactions: async () => {
    const transactions = await db.financeTransaction.findMany({
      orderBy: { occurredAt: "desc" },
      include: { account: { select: { name: true } } },
    });
    const rows = transactions.map((tx) => [
      toUtcDateInput(tx.occurredAt),
      tx.kind,
      tx.amount.toString(),
      tx.currency,
      tx.category,
      tx.note ?? "",
      tx.account?.name ?? "",
      tx.recurringRule ?? "",
    ]);
    return csvResponse(
      "transactions",
      ["Date", "Kind", "Amount", "Currency", "Category", "Note", "Account", "RecurringRule"],
      rows,
    );
  },

  accounts: async () => {
    const accounts = await db.financeAccount.findMany({
      orderBy: { name: "asc" },
    });
    const rows = accounts.map((acc) => [acc.name, acc.type, acc.balance.toString(), acc.currency]);
    return csvResponse("accounts", ["Name", "Type", "Balance", "Currency"], rows);
  },

  budgets: async () => {
    const budgets = await db.financeBudget.findMany({
      orderBy: [{ month: "desc" }, { category: "asc" }],
    });
    const rows = budgets.map((b) => [b.month, b.category, b.limitAmount.toString(), b.currency]);
    return csvResponse("budgets", ["Month", "Category", "Limit", "Currency"], rows);
  },

  memories: async () => {
    const memories = await db.userMemory.findMany({
      orderBy: [{ category: "asc" }, { key: "asc" }],
    });
    const rows = memories.map((m) => [
      m.category,
      m.key,
      m.value,
      m.confidence,
      toIsoTimestamp(m.updatedAt),
    ]);
    return csvResponse("memories", ["Category", "Key", "Value", "Confidence", "UpdatedAt"], rows);
  },

  actions: async () => {
    const actions = await db.pendingAction.findMany({
      orderBy: { createdAt: "desc" },
    });
    const rows = actions.map((a) => [
      toIsoTimestamp(a.createdAt),
      a.source,
      a.actionType,
      a.summary,
      a.status,
      toIsoTimestamp(a.expiresAt),
      toIsoTimestamp(a.resolvedAt),
      a.resolvedBy ?? "",
      a.error ?? "",
    ]);
    return csvResponse(
      "actions",
      [
        "CreatedAt",
        "Source",
        "ActionType",
        "Summary",
        "Status",
        "ExpiresAt",
        "ResolvedAt",
        "ResolvedBy",
        "Error",
      ],
      rows,
    );
  },
};

const EXPORT_TYPES = Object.keys(EXPORT_HANDLERS) as CsvExportType[];
const UNKNOWN_EXPORT_TYPE_MSG = `Unknown export type. Use ${EXPORT_TYPES.slice(0, -1).join(", ")}, or ${EXPORT_TYPES.at(-1)}.`;

function isCsvExportType(type: string): type is CsvExportType {
  return Object.hasOwn(EXPORT_HANDLERS, type);
}

export const Route = createFileRoute("/api/export")({
  server: {
    handlers: {
      // GET /api/export?type=finance|reviews|items|transactions|accounts|budgets|memories|actions
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const type = getSearchParams(request).get("type") || "finance";
        if (!isCsvExportType(type)) {
          return bad(UNKNOWN_EXPORT_TYPE_MSG);
        }

        return EXPORT_HANDLERS[type]();
      },
    },
  },
});
