import { tool } from "ai";
import { z } from "zod";
import { manageReminderOutputSchema } from "@/lib/ai/output-schemas/core";
import { formatDateKeyInTimezone, formatTimeInTimezone } from "@/lib/ai/timezone";
import {
  createReminder,
  deleteReminder,
  listReminders,
  parseRemindAt,
} from "@/lib/services/reminders";

export interface BuildReminderToolsOptions {
  timezone: string;
}

interface ReminderRecordLike {
  id: string;
  itemId: string;
  remindAt: Date;
  sent: boolean;
  sentAt: Date | null;
  createdAt: Date;
  item?: {
    id: string;
    title: string;
    type: string;
    status: string;
  };
}

function serializeToolReminder(rem: ReminderRecordLike, timezone: string) {
  return {
    id: rem.id,
    itemId: rem.itemId,
    remindAt: rem.remindAt.toISOString(),
    remindAtLocal: `${formatDateKeyInTimezone(rem.remindAt, timezone)}T${formatTimeInTimezone(rem.remindAt, timezone)}`,
    sent: rem.sent,
    sentAt: rem.sentAt ? rem.sentAt.toISOString() : null,
    createdAt: rem.createdAt.toISOString(),
    ...(rem.item ? { item: rem.item } : {}),
  };
}

/**
 * Build AI/MCP reminder management tool.
 */
export function buildReminderTools(opts: BuildReminderToolsOptions) {
  const { timezone } = opts;

  return {
    manageReminder: tool({
      description:
        "List, create, or delete reminders attached to an existing Life OS item. When `remindAt` has no timezone offset, the user's timezone applies. Reminders are delivered in the 07:30 morning Slack digest on or after their local day; a reminder due on a day whose digest already ran becomes eligible for the next morning's digest, subject to the 20-reminder batch limit and Slack delivery. If no item exists yet, create the task first with `manageTask` or `quickCaptureItem` and pass its `itemId`.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "delete"]),
        id: z.string().trim().min(1).optional().describe("Reminder ID (required for delete)"),
        itemId: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Item ID (required for create; optional filter for list)"),
        remindAt: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            "Reminder date/time (`YYYY-MM-DDTHH:mm[:ss]` with optional `Z` or `±HH:MM`, or `YYYY-MM-DD`); wall times without an offset use the user's timezone",
          ),
        includeSent: z
          .boolean()
          .optional()
          .describe("Include already-sent reminders when action is 'list' (default false)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Max reminders to return when action is 'list' (default 50)"),
      }),
      outputSchema: manageReminderOutputSchema,
      execute: async (args): Promise<z.infer<typeof manageReminderOutputSchema>> => {
        if (args.action === "list") {
          const rows = await listReminders({
            itemId: args.itemId,
            includeSent: args.includeSent,
            limit: args.limit,
          });
          return {
            action: "list",
            timezone,
            count: rows.length,
            reminders: rows.map((row) => serializeToolReminder(row, timezone)),
          };
        }

        if (args.action === "create") {
          if (!args.itemId) {
            throw new Error("Creating a reminder requires 'itemId'.");
          }
          if (!args.remindAt) {
            throw new Error("Creating a reminder requires 'remindAt'.");
          }
          const remindAt = parseRemindAt(args.remindAt, timezone);
          const created = await createReminder({
            itemId: args.itemId,
            remindAt,
          });
          return {
            action: "create",
            timezone,
            reminder: serializeToolReminder(created, timezone),
          };
        }

        // action === "delete"
        if (!args.id) {
          throw new Error("Deleting a reminder requires 'id'.");
        }
        await deleteReminder(args.id);
        return {
          action: "delete",
          deleted: true,
          id: args.id,
        };
      },
    }),
  };
}
