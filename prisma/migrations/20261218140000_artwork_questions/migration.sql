-- AlterEnum
ALTER TYPE "ConsentType" ADD VALUE 'USER_AGREEMENT';

-- CreateTable
CREATE TABLE "ArtworkQuestion" (
    "id" TEXT NOT NULL,
    "artworkId" TEXT NOT NULL,
    "askerId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    "hiddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArtworkQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ArtworkQuestion_artworkId_answeredAt_idx" ON "ArtworkQuestion"("artworkId", "answeredAt");

-- CreateIndex
CREATE INDEX "ArtworkQuestion_askerId_createdAt_idx" ON "ArtworkQuestion"("askerId", "createdAt");

-- AddForeignKey
ALTER TABLE "ArtworkQuestion" ADD CONSTRAINT "ArtworkQuestion_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "Artwork"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkQuestion" ADD CONSTRAINT "ArtworkQuestion_askerId_fkey" FOREIGN KEY ("askerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtworkQuestion" ADD CONSTRAINT "ArtworkQuestion_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

