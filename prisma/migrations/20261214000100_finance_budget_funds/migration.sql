-- AlterTable
ALTER TABLE "FinanceBudget" ADD COLUMN "envelopeType" TEXT NOT NULL DEFAULT 'category';
ALTER TABLE "FinanceBudget" ADD COLUMN "carryoverAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;
