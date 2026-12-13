import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { ok, bad, notFound } from "@/lib/api";
import { db } from "@/lib/db";
import { formatCurrency } from "@/lib/currency";
import { loadStoredPrefs } from "@/lib/services/preferences";
import {
  formatDateKeyInTimezone,
  formatMonthKeyInTimezone,
  formatTimeInTimezone,
  formatWeekKeyInTimezone,
  getDayBoundsInTimezone,
  getEffectiveTimezone,
  getMonthBoundsInTimezone,
  toStoredDateKey,
} from "@/lib/ai/timezone";
import { findDueReminders, markRemindersSent } from "@/lib/services/reminders";
import { computeSevenDayConsistency, runScheduler } from "@/lib/services/scheduler";
import { pendingActionListWhere } from "@/lib/services/pending-actions";
import {
  buildEveningCheckInBlocks,
  buildMiddayNudgeBlocks,
  buildMorningBriefingBlocks,
  buildWeeklyReviewBlocks,
} from "@/lib/slack/blocks";
import { isSlackConfigured, postSlackMessage } from "@/lib/slack/client";
import { isNotificationCronJob, JOB_GROUP, shouldSend } from "@/lib/notification-policy";

function verifyCronSecret(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const incoming = match[1].trim();
  const a = Buffer.from(incoming, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

function buildDateKeyForJob(job: string, now: Date, timezone: string): string {
  if (job === "weekly") {
    return formatWeekKeyInTimezone(now, timezone);
  }
  if (job === "reminders") {
    // Minute-bucketed idempotency so reminders can fire periodically throughout the day
    const dayKey = formatDateKeyInTimezone(now, timezone);
    return `${dayKey}T${formatTimeInTimezone(now, timezone)}`;
  }
  return formatDateKeyInTimezone(now, timezone);
}

async function acquireNotificationLock(
  jobKey: string,
  dateKey: string,
  channel: string,
): Promise<boolean> {
  try {
    await db.notificationLog.create({
      data: { jobKey, dateKey, channel },
    });
    return true;
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return false;
    }
    throw err;
  }
}

async function handleCron(req: Request, job: string): Promise<Response> {
  if (!verifyCronSecret(req)) {
    return bad("Unauthorized", 401);
  }

  if (job !== "scheduler" && !isNotificationCronJob(job)) {
    return notFound(`Unknown cron job: ${job}`);
  }

  const prefs = await loadStoredPrefs();
  const timezone = getEffectiveTimezone(prefs.timezone);
  const currency = prefs.currency === "USD" ? "USD" : "VND";
  const now = new Date();
  const dateKey = buildDateKeyForJob(job, now, timezone);
  const skipped = (reason: string, extra?: Record<string, unknown>) =>
    ok({ ok: true, job, dateKey, skipped: true, reason, ...extra });

  if (job === "scheduler") {
    const acquired = await acquireNotificationLock("scheduler", dateKey, "system");
    if (!acquired) {
      return skipped("already_executed");
    }
    const schedulerResult = await runScheduler(db, now, timezone);
    return ok({ ok: true, job, dateKey, scheduler: schedulerResult });
  }

  let morningScheduler: Awaited<ReturnType<typeof runScheduler>> | null = null;
  if (job === "morning") {
    // Run the daily scheduler before Slack/policy gates for single-cron deploys (vercel.json)
    const schedulerAcquired = await acquireNotificationLock("scheduler", dateKey, "system");
    if (schedulerAcquired) {
      morningScheduler = await runScheduler(db, now, timezone);
    }
  }
  const morningExtra = morningScheduler ? { scheduler: morningScheduler.summary } : undefined;

  if (!isSlackConfigured()) {
    return skipped("Slack is not configured", morningExtra);
  }

  if (isNotificationCronJob(job)) {
    const gate = shouldSend(prefs.notifications, JOB_GROUP[job], now, timezone);
    if (!gate.send) {
      return skipped(gate.reason, morningExtra);
    }
  }

  const acquired = await acquireNotificationLock(job, dateKey, "slack");
  if (!acquired) {
    return skipped("already_executed", morningExtra);
  }

  const {
    start: todayStart,
    end: todayEnd,
    nextStart: nextDayStart,
    dateKey: todayKey,
  } = getDayBoundsInTimezone(now, timezone);

  if (job === "morning") {
    const monthKey = formatMonthKeyInTimezone(now, timezone);
    const { start: monthStart, end: monthEnd } = getMonthBoundsInTimezone(monthKey, timezone);
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);

    const [tasks, overdueTasks, habits, monthExpenses, pendingActions, dueReminders] =
      await Promise.all([
        db.item.findMany({
          where: {
            type: "task",
            status: "active",
            OR: [
              { dueDate: { gte: todayStart, lte: todayEnd } },
              { scheduledAt: { gte: todayStart, lte: todayEnd } },
              { timeBlockStart: { gte: todayStart, lte: todayEnd } },
            ],
          },
          orderBy: [{ priority: "desc" }, { dueDate: "asc" }],
          take: 10,
        }),
        db.item.findMany({
          where: { type: "task", status: "active", dueDate: { lt: todayStart } },
          orderBy: { dueDate: "asc" },
          take: 10,
        }),
        db.item.findMany({
          where: { type: "habit", status: "active" },
          include: { habitLogs: { where: { date: { gte: sevenDaysAgo } } } },
          take: 10,
        }),
        db.financeTransaction.aggregate({
          where: { kind: "expense", occurredAt: { gte: monthStart, lt: monthEnd } },
          _sum: { amount: true },
        }),
        db.pendingAction.findMany({
          where: pendingActionListWhere("pending", now),
          orderBy: { createdAt: "desc" },
          take: 5,
        }),
        findDueReminders(nextDayStart, { exclusive: true }),
      ]);

    const spent = Number(monthExpenses._sum.amount ?? 0);
    const cashflowNote = `Đã chi ${formatCurrency(spent, currency)} trong tháng ${monthKey}`;

    const blocks = buildMorningBriefingBlocks({
      dateLabel: todayKey,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, durationMinutes: t.durationMinutes })),
      reminders: dueReminders.map((r) => {
        const dayKey = formatDateKeyInTimezone(r.remindAt, timezone);
        const time = formatTimeInTimezone(r.remindAt, timezone);
        return {
          title: r.item.title,
          timeLabel: dayKey === todayKey ? time : `${dayKey} ${time}`,
        };
      }),
      overdueTasks: overdueTasks.map((t) => ({ id: t.id, title: t.title })),
      habits: habits.map((h) => ({
        id: h.id,
        title: h.title,
        doneToday: h.habitLogs.some((l) => toStoredDateKey(l.date) === todayKey),
      })),
      cashflowNote,
      pendingActions: pendingActions.map((p) => ({ id: p.id, summary: p.summary })),
    });

    const sent = await postSlackMessage({
      text: `☀️ Chào buổi sáng ${todayKey} — ${tasks.length} việc hôm nay`,
      blocks,
    });

    let remindersSent = 0;
    if (sent?.ok && dueReminders.length > 0) {
      const marked = await markRemindersSent(dueReminders.map((r) => r.id));
      remindersSent = marked.count;
    }

    return ok({
      ok: true,
      job,
      dateKey,
      sent: Boolean(sent?.ok),
      remindersSent,
      ...(morningScheduler ? { scheduler: morningScheduler.summary } : {}),
    });
  }

  if (job === "midday") {
    const remainingTasks = await db.item.findMany({
      where: {
        type: "task",
        status: "active",
        OR: [
          { dueDate: { gte: todayStart, lte: todayEnd } },
          { scheduledAt: { gte: todayStart, lte: todayEnd } },
          { timeBlockStart: { gte: todayStart, lte: todayEnd } },
        ],
      },
      orderBy: [{ priority: "desc" }],
      take: 8,
    });

    const blocks = buildMiddayNudgeBlocks({
      remainingTasks: remainingTasks.map((t) => ({ id: t.id, title: t.title })),
    });

    const sent = await postSlackMessage({
      text: `🌤️ Check-in giữa ngày — còn ${remainingTasks.length} việc`,
      blocks,
    });

    return ok({ ok: true, job, dateKey, sent: Boolean(sent?.ok) });
  }

  if (job === "evening") {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);
    const [completedCount, remainingTasks, habits, todaySpentAgg] = await Promise.all([
      db.item.count({
        where: {
          type: "task",
          status: "done",
          completedAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      db.item.findMany({
        where: {
          type: "task",
          status: "active",
          OR: [
            { dueDate: { gte: todayStart, lte: todayEnd } },
            { scheduledAt: { gte: todayStart, lte: todayEnd } },
            { timeBlockStart: { gte: todayStart, lte: todayEnd } },
          ],
        },
        take: 8,
      }),
      db.item.findMany({
        where: { type: "habit", status: "active" },
        include: { habitLogs: { where: { date: { gte: sevenDaysAgo } } } },
        take: 10,
      }),
      db.financeTransaction.aggregate({
        where: { kind: "expense", occurredAt: { gte: todayStart, lte: todayEnd } },
        _sum: { amount: true },
      }),
    ]);

    const habitsLeft = habits
      .filter((h) => !h.habitLogs.some((l) => toStoredDateKey(l.date) === todayKey))
      .map((h) => ({ id: h.id, title: h.title }));

    const todaySpent = Number(todaySpentAgg._sum.amount ?? 0);
    const blocks = buildEveningCheckInBlocks({
      completedCount,
      remainingTasks: remainingTasks.map((t) => ({ id: t.id, title: t.title })),
      habitsLeft,
      todaySpentText: todaySpent > 0 ? formatCurrency(todaySpent, currency) : undefined,
    });

    const sent = await postSlackMessage({
      text: `🌙 Tổng kết cuối ngày ${todayKey} — xong ${completedCount} việc`,
      blocks,
    });

    return ok({ ok: true, job, dateKey, sent: Boolean(sent?.ok) });
  }

  if (job === "weekly") {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000);
    const [completedTasksCount, tasksCreatedCount, habits, weekTxs, topProjects] =
      await Promise.all([
        db.item.count({
          where: { type: "task", status: "done", completedAt: { gte: sevenDaysAgo } },
        }),
        db.item.count({
          where: { type: "task", createdAt: { gte: sevenDaysAgo } },
        }),
        db.item.findMany({
          where: { type: "habit", status: "active" },
          include: { habitLogs: { where: { date: { gte: sevenDaysAgo } } } },
        }),
        db.financeTransaction.findMany({
          where: { occurredAt: { gte: sevenDaysAgo } },
        }),
        db.project.findMany({
          where: { status: "active" },
          orderBy: { updatedAt: "desc" },
          take: 5,
        }),
      ]);

    const habitAvgConsistency =
      habits.length > 0
        ? Math.round(
            habits.reduce(
              (acc, h) =>
                acc +
                computeSevenDayConsistency(
                  h.habitLogs.map((l) => l.date),
                  now,
                ),
              0,
            ) / habits.length,
          )
        : 0;

    let income = 0;
    let expense = 0;
    for (const tx of weekTxs) {
      if (tx.kind === "income") income += Number(tx.amount);
      if (tx.kind === "expense") expense += Number(tx.amount);
    }

    const blocks = buildWeeklyReviewBlocks({
      weekRange: `${formatDateKeyInTimezone(sevenDaysAgo, timezone)} → ${todayKey}`,
      completedTasksCount,
      tasksCreatedCount,
      habitAvgConsistency,
      incomeText: formatCurrency(income, currency),
      expenseText: formatCurrency(expense, currency),
      topProjects: topProjects.map((p) => ({ name: p.name, progress: p.progress })),
    });

    const sent = await postSlackMessage({
      text: `📊 Weekly Review (${dateKey}) — hoàn thành ${completedTasksCount} việc`,
      blocks,
    });

    return ok({ ok: true, job, dateKey, sent: Boolean(sent?.ok) });
  }

  // job === "reminders"
  const dueReminders = await findDueReminders(now);

  let sentCount = 0;
  for (const rem of dueReminders) {
    const res = await postSlackMessage({
      text: `⏰ Nhắc nhẹ: *${rem.item.title}*`,
    });
    if (res?.ok) {
      await markRemindersSent([rem.id]);
      sentCount++;
    }
  }

  return ok({ ok: true, job, dateKey, dueCount: dueReminders.length, sentCount });
}

export const Route = createFileRoute("/api/cron/$job")({
  server: {
    handlers: {
      GET: async ({ request, params }) => handleCron(request, params.job),
      POST: async ({ request, params }) => handleCron(request, params.job),
    },
  },
});
