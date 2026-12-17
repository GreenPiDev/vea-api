import { decimalToMinor, minorToDecimal, stripTrailingZeros } from './money';

describe('minorToDecimal', () => {
  it.each([
    [15050n, '150.5'],
    [15000n, '150'],
    [15055n, '150.55'],
    [5n, '0.05'],
    [0n, '0'],
    // Larger than Number.MAX_SAFE_INTEGER minor units — still exact.
    [9_007_199_254_740_993n, '90071992547409.93'],
  ])('%s → %s', (minor, expected) => {
    expect(minorToDecimal(minor)).toBe(expected);
  });

  it('rejects negative amounts', () => {
    expect(() => minorToDecimal(-1n)).toThrow(RangeError);
  });
});

describe('decimalToMinor', () => {
  it.each([
    ['150.5', 15050n],
    ['150.50', 15050n],
    ['150', 15000n],
    ['150.0', 15000n],
    ['0.05', 5n],
    [150.5, 15050n],
    [0.1, 10n],
    // 0.1 + 0.2 style float noise must not sneak through as a "match".
    [1.15, 115n],
  ])('%s → %s', (value, expected) => {
    expect(decimalToMinor(value)).toBe(expected);
  });

  it('round-trips with minorToDecimal', () => {
    for (const minor of [0n, 1n, 10n, 99n, 100n, 123_456_789n]) {
      expect(decimalToMinor(minorToDecimal(minor))).toBe(minor);
    }
  });

  it.each(['1.234', '-5', 'abc', '', '1,5', '1e3'])(
    'rejects %p instead of rounding it',
    (value) => {
      expect(() => decimalToMinor(value)).toThrow(RangeError);
    },
  );

  it('rejects a float with sub-cent precision', () => {
    expect(() => decimalToMinor(0.123)).toThrow(RangeError);
  });
});

describe('stripTrailingZeros (iyzico signature form)', () => {
  // The exact examples from iyzico's "İmza yanıtının doğrulanması" page.
  it.each([
    ['10', '10'],
    ['10.0', '10'],
    ['10.5', '10.5'],
    ['10.50', '10.5'],
    ['10.510', '10.51'],
    ['10.5105', '10.5105'],
    ['10.51050', '10.5105'],
    [10.5, '10.5'],
    [10, '10'],
  ])('%p → %s', (value, expected) => {
    expect(stripTrailingZeros(value)).toBe(expected);
  });
});
