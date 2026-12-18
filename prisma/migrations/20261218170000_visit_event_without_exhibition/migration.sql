-- An artwork can now be viewed on its own page, outside any exhibition.
ALTER TABLE "VisitEvent" DROP CONSTRAINT "VisitEvent_exhibitionId_fkey";
ALTER TABLE "VisitEvent" ALTER COLUMN "exhibitionId" DROP NOT NULL;
ALTER TABLE "VisitEvent" ADD CONSTRAINT "VisitEvent_exhibitionId_fkey" FOREIGN KEY ("exhibitionId") REFERENCES "Exhibition"("id") ON DELETE SET NULL ON UPDATE CASCADE;
