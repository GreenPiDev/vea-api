-- CreateEnum
CREATE TYPE "OfferKind" AS ENUM ('OFFER', 'BUY_NOW');

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "kind" "OfferKind" NOT NULL DEFAULT 'OFFER',
ADD COLUMN     "paymentDeadline" TIMESTAMP(3),
ADD COLUMN     "shippingAddress" JSONB;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "checkoutToken" TEXT,
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "providerItemRef" TEXT;

-- CreateIndex
CREATE INDEX "Offer_kind_status_paymentDeadline_idx" ON "Offer"("kind", "status", "paymentDeadline");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_checkoutToken_key" ON "Transaction"("checkoutToken");

