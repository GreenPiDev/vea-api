/**
 * How the money of one sale is shared out (business rules, 2026-12-16):
 *
 *  - The artist gets `artistShareBps` (80 %) of the artwork's price, never
 *    reduced by anything. The rest of the price (20 %) is the pool.
 *  - Card payments: the provider (iyzico) keeps `cardFeeBps` (4.29 %) of the
 *    amount charged + a fixed fee per transaction (per currency). The buyer
 *    carries `buyerFeeShareBps` (50 %) of that fee on top of the price — shown
 *    before paying —, the pool carries the rest. The fee is taken from the
 *    whole amount charged, buyer's share included, so the total is solved
 *    exactly: T = (P + s·c) / (1 − s·r).
 *  - Bank transfers: no provider fee — the buyer pays the price, the pool is
 *    the whole 20 %.
 *  - The net pool goes `agoraShareBps` (85 %) to Agora, the rest (15 %) to
 *    Green Pi Enerji, whose share is shown after a notional corporate tax of
 *    `greenPiTaxBps` (25 %). Agora pays its own tax.
 *
 * Everything is integer minor units (kuruş/cents) in bigint; each step rounds
 * half up once and the last share of every split takes the remainder, so the
 * parts always add up to the whole exactly — no rounding drift.
 */

export const BPS = 10_000;
const BPS_N = 10_000n;

export interface RevenueRates {
  /** Artist's share of the price. 8000 = 80 %. */
  artistShareBps: number;
  /** Card provider's percentage fee on the amount charged. 429 = 4.29 %. */
  cardFeeBps: number;
  /** Card provider's fixed fee per transaction, minor units, per currency. */
  cardFixedFees: Record<string, bigint>;
  /** Part of the card fee added to the buyer's total. 5000 = 50 %. */
  buyerFeeShareBps: number;
  /** Agora's share of the net pool; Green Pi Enerji gets the rest. */
  agoraShareBps: number;
  /** Notional corporate tax on Green Pi Enerji's share. */
  greenPiTaxBps: number;
}

export type RevenueMethod = 'CARD' | 'BANK_TRANSFER';

export interface RevenueSplit {
  method: RevenueMethod;
  currency: string;
  /** The artwork's list price. */
  price: bigint;
  /** Added to the price for the buyer (card only). */
  buyerFee: bigint;
  /** What the buyer pays: price + buyerFee. */
  total: bigint;
  /** The card provider's estimated fee on `total` (0 for bank transfers). */
  providerFee: bigint;
  /** The pool's part of providerFee (providerFee − buyerFee). */
  poolFee: bigint;
  artistShare: bigint;
  /** price − artistShare, before the provider fee. */
  pool: bigint;
  /** pool − poolFee: shared between Agora and Green Pi. */
  netPool: bigint;
  agoraShare: bigint;
  greenPiShare: bigint;
  greenPiTax: bigint;
  greenPiNet: bigint;
}

export class RevenueSplitError extends Error {}

/** a × bps / 10000, rounded half up (a ≥ 0). */
function share(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + BPS_N / 2n) / BPS_N;
}

/** n / d rounded half up (n ≥ 0, d > 0). */
function divRound(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

/** Problems with a rate set, as messages; empty = usable. */
export function rateProblems(rates: RevenueRates): string[] {
  const problems: string[] = [];
  const bps: [keyof RevenueRates, number][] = [
    ['artistShareBps', rates.artistShareBps],
    ['cardFeeBps', rates.cardFeeBps],
    ['buyerFeeShareBps', rates.buyerFeeShareBps],
    ['agoraShareBps', rates.agoraShareBps],
    ['greenPiTaxBps', rates.greenPiTaxBps],
  ];
  for (const [key, value] of bps) {
    if (!Number.isInteger(value) || value < 0 || value > BPS) {
      problems.push(`${key} must be an integer between 0 and ${BPS}`);
    }
  }
  // A 100 % card fee would make the total infinite.
  if (rates.cardFeeBps >= BPS) problems.push('cardFeeBps must be below 100 %');
  for (const [currency, fee] of Object.entries(rates.cardFixedFees)) {
    if (fee < 0n)
      problems.push(`cardFixedFees.${currency} must not be negative`);
  }
  return problems;
}

/** The card provider's fixed fee for a currency (0 when none is set). */
export function fixedFeeFor(rates: RevenueRates, currency: string): bigint {
  return rates.cardFixedFees[currency] ?? 0n;
}

/**
 * What the buyer pays by card for a price: solves T = P + s·(r·T + c) and
 * rounds half up to a minor unit.
 */
export function cardTotal(
  price: bigint,
  currency: string,
  rates: RevenueRates,
): bigint {
  const s = BigInt(rates.buyerFeeShareBps);
  const r = BigInt(rates.cardFeeBps);
  const c = fixedFeeFor(rates, currency);
  const numerator = price * BPS_N * BPS_N + s * c * BPS_N;
  const denominator = BPS_N * BPS_N - s * r;
  return divRound(numerator, denominator);
}

/** The card provider's fee on an amount charged: r·T + c. */
export function cardProviderFee(
  total: bigint,
  currency: string,
  rates: RevenueRates,
): bigint {
  return share(total, rates.cardFeeBps) + fixedFeeFor(rates, currency);
}

export function calculateRevenueSplit(
  price: bigint,
  currency: string,
  method: RevenueMethod,
  rates: RevenueRates,
): RevenueSplit {
  if (price <= 0n) throw new RevenueSplitError('price must be positive');
  const problems = rateProblems(rates);
  if (problems.length) throw new RevenueSplitError(problems.join('; '));

  const artistShare = share(price, rates.artistShareBps);
  const pool = price - artistShare;

  let total = price;
  let providerFee = 0n;
  if (method === 'CARD') {
    total = cardTotal(price, currency, rates);
    providerFee = cardProviderFee(total, currency, rates);
  }
  const buyerFee = total - price;
  const poolFee = providerFee - buyerFee;
  const netPool = pool - poolFee;
  // poolFee can be −1 when the buyer carries the whole fee (rounding the
  // total up); that kuruş just stays in the pool.
  if (netPool < 0n) {
    // Only on absurd rates or a price close to the fixed fee.
    throw new RevenueSplitError('the provider fee does not fit in the pool');
  }

  const agoraShare = share(netPool, rates.agoraShareBps);
  const greenPiShare = netPool - agoraShare;
  const greenPiTax = share(greenPiShare, rates.greenPiTaxBps);
  return {
    method,
    currency,
    price,
    buyerFee,
    total,
    providerFee,
    poolFee,
    artistShare,
    pool,
    netPool,
    agoraShare,
    greenPiShare,
    greenPiTax,
    greenPiNet: greenPiShare - greenPiTax,
  };
}

// ---- Snapshot stored on the order (Offer.revenueSplit) -------------------
// JSON can't hold bigint: amounts are decimal strings of minor units.

export interface RevenueSnapshot {
  version: 1;
  rates: {
    artistShareBps: number;
    cardFeeBps: number;
    /** The fixed fee that applied to this sale's currency, minor units. */
    cardFixedFee: string;
    buyerFeeShareBps: number;
    agoraShareBps: number;
    greenPiTaxBps: number;
  };
  split: Record<Exclude<keyof RevenueSplit, 'method' | 'currency'>, string> & {
    method: RevenueMethod;
    currency: string;
  };
}

const AMOUNT_KEYS = [
  'price',
  'buyerFee',
  'total',
  'providerFee',
  'poolFee',
  'artistShare',
  'pool',
  'netPool',
  'agoraShare',
  'greenPiShare',
  'greenPiTax',
  'greenPiNet',
] as const;

export function toRevenueSnapshot(
  split: RevenueSplit,
  rates: RevenueRates,
): RevenueSnapshot {
  const amounts = Object.fromEntries(
    AMOUNT_KEYS.map((key) => [key, split[key].toString()]),
  ) as Record<(typeof AMOUNT_KEYS)[number], string>;
  return {
    version: 1,
    rates: {
      artistShareBps: rates.artistShareBps,
      cardFeeBps: rates.cardFeeBps,
      cardFixedFee: fixedFeeFor(rates, split.currency).toString(),
      buyerFeeShareBps: rates.buyerFeeShareBps,
      agoraShareBps: rates.agoraShareBps,
      greenPiTaxBps: rates.greenPiTaxBps,
    },
    split: { ...amounts, method: split.method, currency: split.currency },
  };
}

/** Reads a stored snapshot back; null for anything that isn't one. */
export function fromRevenueSnapshot(value: unknown): {
  split: RevenueSplit;
  rates: RevenueSnapshot['rates'];
} | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as Partial<RevenueSnapshot>;
  if (snapshot.version !== 1 || !snapshot.split || !snapshot.rates) {
    return null;
  }
  try {
    const amounts = Object.fromEntries(
      AMOUNT_KEYS.map((key) => [key, BigInt(snapshot.split![key])]),
    ) as Record<(typeof AMOUNT_KEYS)[number], bigint>;
    return {
      split: {
        ...amounts,
        method: snapshot.split.method,
        currency: snapshot.split.currency,
      },
      rates: snapshot.rates,
    };
  } catch {
    return null;
  }
}
