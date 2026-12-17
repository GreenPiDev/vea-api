import {
  calculateRevenueSplit,
  cardProviderFee,
  fromRevenueSnapshot,
  rateProblems,
  RevenueSplitError,
  toRevenueSnapshot,
  type RevenueRates,
  type RevenueSplit,
} from './revenue-split';
import { DEFAULT_REVENUE_RATES } from './revenue-defaults';

const rates: RevenueRates = DEFAULT_REVENUE_RATES;

function expectBalanced(split: RevenueSplit) {
  expect(split.total).toBe(split.price + split.buyerFee);
  expect(split.artistShare + split.pool).toBe(split.price);
  expect(split.buyerFee + split.poolFee).toBe(split.providerFee);
  expect(split.agoraShare + split.greenPiShare).toBe(split.netPool);
  expect(split.greenPiTax + split.greenPiNet).toBe(split.greenPiShare);
  // Every kuruş the buyer pays ends up somewhere, exactly once.
  expect(
    split.artistShare +
      split.agoraShare +
      split.greenPiShare +
      split.providerFee,
  ).toBe(split.total);
}

describe('calculateRevenueSplit', () => {
  it('defaults: 80 % artist, 4.29 % + 0.25 TL card fee, half to the buyer, 85/15, 25 % tax', () => {
    expect(rates.artistShareBps).toBe(8000);
    expect(rates.cardFeeBps).toBe(429);
    expect(rates.cardFixedFees.TRY).toBe(25n);
    expect(rates.buyerFeeShareBps).toBe(5000);
    expect(rates.agoraShareBps).toBe(8500);
    expect(rates.greenPiTaxBps).toBe(2500);
  });

  it('card, 100.000 TL: the buyer pays 102.192,15 TL and the real fee is split in half', () => {
    const split = calculateRevenueSplit(10_000_000n, 'TRY', 'CARD', rates);
    expect(split.total).toBe(10_219_215n);
    expect(split.buyerFee).toBe(219_215n);
    // 4.29 % of 102.192,15 = 4.384,04 + 0,25
    expect(split.providerFee).toBe(438_429n);
    expect(split.poolFee).toBe(219_214n);
    expect(split.artistShare).toBe(8_000_000n);
    expect(split.pool).toBe(2_000_000n);
    expect(split.netPool).toBe(1_780_786n);
    expect(split.agoraShare).toBe(1_513_668n);
    expect(split.greenPiShare).toBe(267_118n);
    expect(split.greenPiTax).toBe(66_780n);
    expect(split.greenPiNet).toBe(200_338n);
    expectBalanced(split);
  });

  it('the fee is computed on the total charged, so it matches what the provider takes', () => {
    const split = calculateRevenueSplit(10_000_000n, 'TRY', 'CARD', rates);
    expect(cardProviderFee(split.total, 'TRY', rates)).toBe(split.providerFee);
    // Half/half within one kuruş.
    expect(split.buyerFee - split.poolFee).toBeGreaterThanOrEqual(0n);
    expect(split.buyerFee - split.poolFee).toBeLessThanOrEqual(1n);
  });

  it('bank transfer: the buyer pays the price, no fee, the pool is the whole 20 %', () => {
    const split = calculateRevenueSplit(
      10_000_000n,
      'TRY',
      'BANK_TRANSFER',
      rates,
    );
    expect(split.total).toBe(10_000_000n);
    expect(split.buyerFee).toBe(0n);
    expect(split.providerFee).toBe(0n);
    expect(split.netPool).toBe(2_000_000n);
    expect(split.agoraShare).toBe(1_700_000n);
    expect(split.greenPiShare).toBe(300_000n);
    expect(split.greenPiTax).toBe(75_000n);
    expect(split.greenPiNet).toBe(225_000n);
    expectBalanced(split);
  });

  it('a currency without a fixed fee only pays the percentage', () => {
    const split = calculateRevenueSplit(100_000n, 'EUR', 'CARD', {
      ...rates,
      cardFixedFees: { TRY: 25n },
    });
    expect(split.providerFee).toBe(
      cardProviderFee(split.total, 'EUR', {
        ...rates,
        cardFixedFees: {},
      }),
    );
    expectBalanced(split);
  });

  it('stays balanced on odd amounts and every rate set (rounding never loses a kuruş)', () => {
    const rateSets: RevenueRates[] = [
      rates,
      { ...rates, buyerFeeShareBps: 0 },
      { ...rates, buyerFeeShareBps: 10_000 },
      {
        ...rates,
        artistShareBps: 7_333,
        agoraShareBps: 6_667,
        greenPiTaxBps: 1_999,
      },
      { ...rates, cardFeeBps: 1, cardFixedFees: { TRY: 0n } },
    ];
    for (const set of rateSets) {
      for (const price of [
        1_000n,
        1_999n,
        12_345n,
        1_000_001n,
        75_000_000n,
        99_999_999_999n,
      ]) {
        for (const method of ['CARD', 'BANK_TRANSFER'] as const) {
          const split = calculateRevenueSplit(price, 'TRY', method, set);
          expectBalanced(split);
          expect(split.netPool).toBeGreaterThanOrEqual(0n);
        }
      }
    }
  });

  it('no buyer share: the buyer pays the price and the pool carries the whole fee', () => {
    const split = calculateRevenueSplit(10_000_000n, 'TRY', 'CARD', {
      ...rates,
      buyerFeeShareBps: 0,
    });
    expect(split.total).toBe(10_000_000n);
    expect(split.poolFee).toBe(429_025n);
  });

  it('refuses a price that cannot carry the fee and nonsense rates', () => {
    expect(() => calculateRevenueSplit(0n, 'TRY', 'CARD', rates)).toThrow(
      RevenueSplitError,
    );
    expect(() =>
      calculateRevenueSplit(10n, 'TRY', 'CARD', {
        ...rates,
        cardFixedFees: { TRY: 1_000n },
      }),
    ).toThrow(RevenueSplitError);
    expect(() =>
      calculateRevenueSplit(1_000n, 'TRY', 'CARD', {
        ...rates,
        artistShareBps: 10_001,
      }),
    ).toThrow(RevenueSplitError);
  });
});

describe('rateProblems', () => {
  it('accepts the defaults and rejects out-of-range or fractional values', () => {
    expect(rateProblems(rates)).toEqual([]);
    expect(rateProblems({ ...rates, cardFeeBps: 10_000 })).not.toEqual([]);
    expect(rateProblems({ ...rates, agoraShareBps: -1 })).not.toEqual([]);
    expect(rateProblems({ ...rates, greenPiTaxBps: 1.5 })).not.toEqual([]);
    expect(rateProblems({ ...rates, cardFixedFees: { TRY: -1n } })).not.toEqual(
      [],
    );
  });
});

describe('revenue snapshot', () => {
  it('round-trips through JSON', () => {
    const split = calculateRevenueSplit(10_000_000n, 'TRY', 'CARD', rates);
    const stored: unknown = JSON.parse(
      JSON.stringify(toRevenueSnapshot(split, rates)),
    );
    const read = fromRevenueSnapshot(stored);
    expect(read?.split).toEqual(split);
    expect(read?.rates.cardFixedFee).toBe('25');
    expect(read?.rates.artistShareBps).toBe(8000);
  });

  it('returns null for anything else', () => {
    expect(fromRevenueSnapshot(null)).toBeNull();
    expect(fromRevenueSnapshot({ version: 2 })).toBeNull();
    expect(
      fromRevenueSnapshot({ version: 1, rates: {}, split: { price: 'x' } }),
    ).toBeNull();
  });
});
