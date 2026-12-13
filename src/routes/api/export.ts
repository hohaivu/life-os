import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { bad, getSearchParams, parseJsonObject, parseStringArray } from "@/lib/api";
import { withApiAuth } from "@/lib/api-auth";
import { toIsoOrNull, toUtcDateInput } from "@/lib/dates";
import type { CsvExportType, FinanceMetadata } from "@/types/life-os";

interface NumericCsvCell {
  readonly kind: "numeric";
  readonly value: string;
}

type CsvCell = string | number | boolean | null | undefined | NumericCsvCell;

interface CsvOptions {
  readonly spreadsheetSafe?: boolean;
}

const STRICT_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;
const FORMULA_TRIGGER_RE = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;
const SPREADSHEET_SAFE_CSV: CsvOptions = { spreadsheetSafe: true };

function numericCell(value: { toString(): string }): NumericCsvCell {
  return { kind: "numeric", value: value.toString() };
}

function isNumericCsvCell(v: CsvCell): v is NumericCsvCell {
  return typeof v === "object" && v !== null && v.kind === "numeric";
}

function csvEscape(v: CsvCell, options?: CsvOptions): string {
  if (v == null) return "";
  if (isNumericCsvCell(v)) {
    if (STRICT_DECIMAL_RE.test(v.value)) {
      return v.value;
    }
    return csvEscape(v.value, options);
  }
  if (typeof v === "number") {
    return String(v);
  }

  let s = String(v);
  if (options?.spreadsheetSafe && FORMULA_TRIGGER_RE.test(s)) {
    s = `'${s}`;
  }
  if (
    s.includes(",") ||
    s.includes('"') ||
    s.includes("\n") ||
    (options?.spreadsheetSafe && s.includes("\r"))
  ) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCSV(rows: CsvCell[][], headers: string[], options?: CsvOptions): string {
  const lines = [headers.map((h) => csvEscape(h, options)).join(",")];
  for (const row of rows) lines.push(row.map((cell) => csvEscape(cell, options)).join(","));
  return lines.join("\n");
}

function csvResponse(
  name: string,
  headers: string[],
  rows: CsvCell[][],
  options?: CsvOptions,
): Response {
  const csv = toCSV(rows, headers, options);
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
      numericCell(tx.amount),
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
      SPREADSHEET_SAFE_CSV,
    );
  },

  accounts: async () => {
    const accounts = await db.financeAccount.findMany({
      orderBy: { name: "asc" },
    });
    const rows = accounts.map((acc) => [
      acc.name,
      acc.type,
      numericCell(acc.balance),
      acc.currency,
    ]);
    return csvResponse(
      "accounts",
      ["Name", "Type", "Balance", "Currency"],
      rows,
      SPREADSHEET_SAFE_CSV,
    );
  },

  budgets: async () => {
    const budgets = await db.financeBudget.findMany({
      orderBy: [{ month: "desc" }, { category: "asc" }],
    });
    const rows = budgets.map((b) => [b.month, b.category, numericCell(b.limitAmount), b.currency]);
    return csvResponse(
      "budgets",
      ["Month", "Category", "Limit", "Currency"],
      rows,
      SPREADSHEET_SAFE_CSV,
    );
  },

  memories: async () => {
    const memories = await db.userMemory.findMany({
      orderBy: [{ category: "asc" }, { key: "asc" }],
    });
    const rows = memories.map((m) => [
      m.category,
      m.key,
      m.value,
      m.source,
      m.evidenceCount,
      m.confidence,
      toIsoOrNull(m.lastObservedAt) ?? "",
      toIsoOrNull(m.expiresAt) ?? "",
      toIsoOrNull(m.updatedAt) ?? "",
    ]);
    return csvResponse(
      "memories",
      [
        "Category",
        "Key",
        "Value",
        "Source",
        "EvidenceCount",
        "Confidence",
        "LastObservedAt",
        "ExpiresAt",
        "UpdatedAt",
      ],
      rows,
      SPREADSHEET_SAFE_CSV,
    );
  },

  actions: async () => {
    const actions = await db.pendingAction.findMany({
      orderBy: { createdAt: "desc" },
    });
    const rows = actions.map((a) => [
      toIsoOrNull(a.createdAt) ?? "",
      a.source,
      a.actionType,
      a.summary,
      a.status,
      toIsoOrNull(a.expiresAt) ?? "",
      toIsoOrNull(a.resolvedAt) ?? "",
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
      SPREADSHEET_SAFE_CSV,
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
      GET: withApiAuth(async ({ request }) => {
        const type = getSearchParams(request).get("type") || "finance";
        if (!isCsvExportType(type)) {
          return bad(UNKNOWN_EXPORT_TYPE_MSG);
        }

        return EXPORT_HANDLERS[type]();
      }),
    },
  },
});
