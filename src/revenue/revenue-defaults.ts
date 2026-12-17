import type { RevenueRates } from './revenue-split';

/**
 * The rates used until a gallery admin saves a set in the panel ("Gelir
 * Dağılımı") — the same values the first migration seeds. The fixed card fee
 * is only known for TL (iyzico's 0,25 TL); other currencies start at 0 and
 * are set from the iyzico contract.
 */
export const DEFAULT_REVENUE_RATES: RevenueRates = {
  artistShareBps: 8000,
  cardFeeBps: 429,
  cardFixedFees: { TRY: 25n },
  buyerFeeShareBps: 5000,
  agoraShareBps: 8500,
  greenPiTaxBps: 2500,
};
