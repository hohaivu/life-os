-- AlterTable
ALTER TABLE "Item" ADD COLUMN "commitment" TEXT NOT NULL DEFAULT 'commit',
ADD COLUMN "hardDeadline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "promisedTo" TEXT;

-- Backfill existing items
UPDATE "Item"
SET "commitment" = 'idea'
WHERE "status" = 'inbox' OR "type" = 'idea';

UPDATE "Item"
SET "commitment" = 'scheduled'
WHERE "type" = 'task'
  AND "status" = 'active'
  AND ("timeBlockStart" IS NOT NULL OR "scheduledAt" IS NOT NULL);

-- CreateIndex
CREATE INDEX "Item_commitment_idx" ON "Item"("commitment");
