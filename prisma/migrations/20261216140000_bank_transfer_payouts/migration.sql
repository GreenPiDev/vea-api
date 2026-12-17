-- AlterTable
ALTER TABLE "ArtistProfile" ADD COLUMN     "payoutAccountHolder" TEXT,
ADD COLUMN     "payoutIban" TEXT;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "paymentReference" TEXT;

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountHolder" TEXT NOT NULL,
    "iban" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArtistPayout" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "iban" TEXT,
    "accountHolder" TEXT,
    "note" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidById" TEXT NOT NULL,

    CONSTRAINT "ArtistPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_organizationId_currency_key" ON "BankAccount"("organizationId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "ArtistPayout_offerId_key" ON "ArtistPayout"("offerId");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_paymentReference_key" ON "Transaction"("paymentReference");

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtistPayout" ADD CONSTRAINT "ArtistPayout_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtistPayout" ADD CONSTRAINT "ArtistPayout_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
