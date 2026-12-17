-- Artwork: most business days to hand a sold work to the carrier. Existing
-- artworks get the default (3).
ALTER TABLE "Artwork" ADD COLUMN "shippingDays" INTEGER NOT NULL DEFAULT 3;

-- Offer: the artwork's shippingDays copied at purchase time.
ALTER TABLE "Offer" ADD COLUMN "shippingDays" INTEGER;

-- Existing purchases get the same 3 business days.
UPDATE "Offer" SET "shippingDays" = 3 WHERE "kind" = 'BUY_NOW';
