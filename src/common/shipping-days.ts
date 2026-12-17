// Limits on Artwork.shippingDays — the most business days the seller takes to
// hand a sold work to the carrier. Mirrored by hand in vea-frontend's
// src/lib/shippingDays.ts (separate repos, same caveat as currencies.ts).
export const DEFAULT_SHIPPING_DAYS = 3;
export const MIN_SHIPPING_DAYS = 1;
export const MAX_SHIPPING_DAYS = 30;
