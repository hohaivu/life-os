import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/db";
import { bad, getSearchParams, parseJsonObject, parseStringArray } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import type { FinanceMetadata } from "@/types/life-os";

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

function csvResponse(name: string, headers: string[], rows: (string | number)[][]): Response {
  const csv = toCSV(rows, headers);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="lifeos-${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}

export const Route = createFileRoute("/api/export")({
  server: {
    handlers: {
      // GET /api/export?type=finance|reviews|items|transactions|accounts|budgets|memories|actions
      GET: async ({ request }) => {
        const auth = await requireAuth(request, { allowApiToken: true });
        if (!auth) return bad("Unauthorized", 401);

        const sp = getSearchParams(request);
        const type = sp.get("type") || "finance";

        if (type === "finance") {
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
              it.dueDate ? new Date(it.dueDate).toISOString().slice(0, 10) : "",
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
        }

        if (type === "reviews") {
          const reviews = await db.review.findMany({ orderBy: { date: "desc" } });
          const rows = reviews.map((r) => [
            r.type,
            new Date(r.date).toISOString().slice(0, 10),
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
        }

        if (type === "items") {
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
            it.dueDate ? new Date(it.dueDate).toISOString().slice(0, 10) : "",
            it.completedAt ? new Date(it.completedAt).toISOString().slice(0, 10) : "",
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
        }

        if (type === "transactions") {
          const transactions = await db.financeTransaction.findMany({
            orderBy: { occurredAt: "desc" },
            include: { account: { select: { name: true } } },
          });
          const rows = transactions.map((tx) => [
            new Date(tx.occurredAt).toISOString().slice(0, 10),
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
        }

        if (type === "accounts") {
          const accounts = await db.financeAccount.findMany({
            orderBy: { name: "asc" },
          });
          const rows = accounts.map((acc) => [
            acc.name,
            acc.type,
            acc.balance.toString(),
            acc.currency,
          ]);
          return csvResponse("accounts", ["Name", "Type", "Balance", "Currency"], rows);
        }

        if (type === "budgets") {
          const budgets = await db.financeBudget.findMany({
            orderBy: [{ month: "desc" }, { category: "asc" }],
          });
          const rows = budgets.map((b) => [
            b.month,
            b.category,
            b.limitAmount.toString(),
            b.currency,
          ]);
          return csvResponse("budgets", ["Month", "Category", "Limit", "Currency"], rows);
        }

        if (type === "memories") {
          const memories = await db.userMemory.findMany({
            orderBy: [{ category: "asc" }, { key: "asc" }],
          });
          const rows = memories.map((m) => [
            m.category,
            m.key,
            m.value,
            m.confidence,
            new Date(m.updatedAt).toISOString(),
          ]);
          return csvResponse(
            "memories",
            ["Category", "Key", "Value", "Confidence", "UpdatedAt"],
            rows,
          );
        }

        if (type === "actions") {
          const actions = await db.pendingAction.findMany({
            orderBy: { createdAt: "desc" },
          });
          const rows = actions.map((a) => [
            new Date(a.createdAt).toISOString(),
            a.source,
            a.actionType,
            a.summary,
            a.status,
            a.expiresAt ? new Date(a.expiresAt).toISOString() : "",
            a.resolvedAt ? new Date(a.resolvedAt).toISOString() : "",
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
        }

        return bad(
          "Unknown export type. Use finance, reviews, items, transactions, accounts, budgets, memories, or actions.",
        );
      },
    },
  },
});
