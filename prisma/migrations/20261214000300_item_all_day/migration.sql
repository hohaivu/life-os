-- AlterTable
ALTER TABLE "Item" ADD COLUMN "allDay" BOOLEAN NOT NULL DEFAULT false;

-- Backfill all-day Google events synced before this column existed: the sync
-- writes them with both bounds at exact UTC midnight (google-sync.ts), and the
-- etag echo guard never rewrites them. False positive: a timed event that runs
-- exactly midnight-to-midnight UTC, which is then ignored for free time.
UPDATE "Item" SET "allDay" = true
WHERE "externalEventId" IS NOT NULL
  AND "timeBlockStart" IS NOT NULL
  AND "timeBlockEnd" > "timeBlockStart"
  AND "timeBlockStart" = date_trunc('day', "timeBlockStart")
  AND "timeBlockEnd" = date_trunc('day', "timeBlockEnd");
