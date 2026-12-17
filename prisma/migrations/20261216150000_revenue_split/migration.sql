-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "buyerFeeAmount" BIGINT,
ADD COLUMN     "revenueSplit" JSONB;

-- CreateTable
CREATE TABLE "RevenueSettings" (
    "id" TEXT NOT NULL,
    "artistShareBps" INTEGER NOT NULL,
    "cardFeeBps" INTEGER NOT NULL,
    "cardFixedFees" JSONB NOT NULL,
    "buyerFeeShareBps" INTEGER NOT NULL,
    "agoraShareBps" INTEGER NOT NULL,
    "greenPiTaxBps" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "RevenueSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RevenueSettings_createdAt_idx" ON "RevenueSettings"("createdAt");

-- AddForeignKey
ALTER TABLE "RevenueSettings" ADD CONSTRAINT "RevenueSettings_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

