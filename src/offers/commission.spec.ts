import { minimumOfferAmount } from './commission';

describe('minimumOfferAmount', () => {
  it('applies the discount cap', () => {
    expect(minimumOfferAmount(100_000n, 40)).toBe(60_000n);
  });

  it('rounds up so the floor can never be undercut by a minor unit', () => {
    // 999 * 0.9 = 899.1 -> 900
    expect(minimumOfferAmount(999n, 10)).toBe(900n);
  });

  it('0% means full price, 100% means anything goes', () => {
    expect(minimumOfferAmount(12_345n, 0)).toBe(12_345n);
    expect(minimumOfferAmount(12_345n, 100)).toBe(0n);
  });

  it('is exact on very large prices', () => {
    expect(minimumOfferAmount(9_007_199_254_740_991n, 10)).toBe(
      8_106_479_329_266_892n,
    );
  });
});
