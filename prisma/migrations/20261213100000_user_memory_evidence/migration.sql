-- AlterTable
ALTER TABLE "UserMemory" ADD COLUMN "evidenceCount" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'explicit',
ADD COLUMN "lastObservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "expiresAt" TIMESTAMP(3);

-- Backfill
UPDATE "UserMemory" SET "lastObservedAt" = "updatedAt";
UPDATE "UserMemory" SET "source" = 'slip_event', "expiresAt" = "updatedAt" + INTERVAL '90 days' WHERE "category" = 'slip_pattern';
