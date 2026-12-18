import type { Prisma } from '@prisma/client';
import { BANK_TRANSFER_PROVIDER } from '../payments/providers';

// The order tables' filters as Prisma conditions. The stages mirror
// vea-frontend's lib/orderDisplay.ts orderStage() — keep the two in sync:
// a refund wins over the offer status, then the status decides.

export const ORDER_STAGES = [
  'awaitingPayment',
  'toShip',
  'shipped',
  'delivered',
  'refunded',
  'cancelled',
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

export const ORDER_PAYMENT_METHODS = ['CARD', 'BANK_TRANSFER'] as const;
export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];

/** The artist's share: due = completed but not yet sent, paid = sent. */
export const PAYOUT_FILTERS = ['due', 'paid'] as const;
export type PayoutFilter = (typeof PAYOUT_FILTERS)[number];

const REFUNDED: Prisma.OfferWhereInput = {
  transaction: { status: 'REFUNDED' },
};
const NOT_REFUNDED: Prisma.OfferWhereInput = { NOT: REFUNDED };

export function stageWhere(stage: OrderStage): Prisma.OfferWhereInput {
  if (stage === 'refunded') return REFUNDED;
  const status: Record<
    Exclude<OrderStage, 'refunded'>,
    Prisma.OfferWhereInput
  > = {
    awaitingPayment: { status: 'ACCEPTED' },
    toShip: { status: 'PAYMENT_HELD' },
    shipped: { status: 'SHIPPED' },
    delivered: { status: { in: ['DELIVERED', 'RELEASED'] } },
    cancelled: {
      status: { in: ['PENDING', 'REJECTED', 'CANCELLED'] },
    },
  };
  return { AND: [status[stage], NOT_REFUNDED] };
}

export function paymentMethodWhere(
  method: OrderPaymentMethod,
): Prisma.OfferWhereInput {
  return method === 'BANK_TRANSFER'
    ? { transaction: { provider: BANK_TRANSFER_PROVIDER } }
    : { transaction: { provider: { not: BANK_TRANSFER_PROVIDER } } };
}

export function payoutWhere(payout: PayoutFilter): Prisma.OfferWhereInput {
  return payout === 'paid'
    ? { payout: { isNot: null } }
    : { AND: [{ status: 'RELEASED', payout: null }, NOT_REFUNDED] };
}

/** Every active filter, ANDed (each is a separate entry so `transaction` keys never collide). */
export function orderFilters(query: {
  stage?: OrderStage;
  paymentMethod?: OrderPaymentMethod;
  payout?: PayoutFilter;
}): Prisma.OfferWhereInput[] {
  const filters: Prisma.OfferWhereInput[] = [];
  if (query.stage) filters.push(stageWhere(query.stage));
  if (query.paymentMethod)
    filters.push(paymentMethodWhere(query.paymentMethod));
  if (query.payout) filters.push(payoutWhere(query.payout));
  return filters;
}
