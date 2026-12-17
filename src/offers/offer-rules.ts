import type { OfferStatus, Prisma } from '@prisma/client';

// Forward-only, matching the flow from the meeting notes:
// Teklif -> Kabul -> Ödeme -> Kargo -> Teslimat -> Tamamlandı.
// ACCEPTED -> CANCELLED: an accepted offer whose payment failed or whose
// reservation ran out (checkout); never a buyer/seller action.
// PAYMENT_HELD -> CANCELLED: the gallery cancelled a paid order before
// shipping it and refunded the buyer (src/orders/).
// SHIPPED -> DELIVERED -> RELEASED: run together when the buyer confirms
// delivery (or the sweep does) — RELEASED is "completed", what sales totals
// count; DELIVERED stays as a step for a future dispute window.
export const ALLOWED_TRANSITIONS: Record<OfferStatus, OfferStatus[]> = {
  PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PAYMENT_HELD', 'CANCELLED'],
  PAYMENT_HELD: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: ['RELEASED'],
  REJECTED: [],
  CANCELLED: [],
  RELEASED: [],
};

// An offer on this artwork has moved past open negotiation — no new offers,
// no other PENDING offer on the same artwork can still be accepted, and no
// direct purchase can start.
export const RESERVING_STATUSES: OfferStatus[] = [
  'ACCEPTED',
  'PAYMENT_HELD',
  'SHIPPED',
  'DELIVERED',
  'RELEASED',
];

// The money is in — the artwork is sold whatever happens with delivery.
export const PAID_STATUSES: OfferStatus[] = [
  'PAYMENT_HELD',
  'SHIPPED',
  'DELIVERED',
  'RELEASED',
];

/**
 * Offer lists ("Teklifler") show bids only; direct purchases are orders and
 * live under /orders (Siparişlerim / Satışlar).
 */
export const BID_WHERE = { kind: 'OFFER' } satisfies Prisma.OfferWhereInput;

/**
 * Offers that make an artwork read as "sold" to visitors (red dot, offer and
 * buy buttons gone): the artist's informal APPROVED decision (see
 * Offer.artistDecision) or a real, paid sale. Responses expose only whether
 * one exists (`hasApprovedOffer`), never which offer or buyer.
 */
export const SOLD_FOR_DISPLAY_OFFER_WHERE: Prisma.OfferWhereInput = {
  OR: [{ artistDecision: 'APPROVED' }, { status: { in: PAID_STATUSES } }],
};
