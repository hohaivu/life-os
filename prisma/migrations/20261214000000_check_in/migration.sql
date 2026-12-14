-- CreateTable
CREATE TABLE "CheckIn" (
    "id" TEXT NOT NULL,
    "energy" INTEGER NOT NULL,
    "valence" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CheckIn_createdAt_idx" ON "CheckIn"("createdAt");
