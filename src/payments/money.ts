// Money crosses into the payment provider as decimal strings ("150.5") and
// comes back as JSON numbers or strings. Inside vea it's always minor units
// in a bigint (Artwork.priceAmount / Offer.amount), so these two functions are
// the only place the two meet — exact string/bigint arithmetic, never a float
// multiplication (0.1 * 100 !== 10 in floating point).
//
// Every currency vea supports (TRY, USD, EUR, GBP) has 2 minor digits.
const MINOR_DIGITS = 2;
const MINOR_PER_MAJOR = 10n ** BigInt(MINOR_DIGITS);

/**
 * 15050n → "150.5", 15000n → "150", 5n → "0.05". No trailing zeros — the
 * form iyzico uses when it signs a response ("Ardıl sıfırlar"), so the same
 * string serves for requests and signature checks.
 */
export function minorToDecimal(minor: bigint): string {
  if (minor < 0n) throw new RangeError('Negative amounts are not supported');
  const major = minor / MINOR_PER_MAJOR;
  const fraction = (minor % MINOR_PER_MAJOR)
    .toString()
    .padStart(MINOR_DIGITS, '0')
    .replace(/0+$/, '');
  return fraction ? `${major}.${fraction}` : `${major}`;
}

/**
 * "150.5" / 150.5 / "150.50" → 15050n. Throws on anything that isn't a plain
 * non-negative decimal with at most 2 fraction digits (after dropping
 * trailing zeros) — a provider amount we can't represent exactly must never
 * be silently rounded into a "matching" price.
 */
export function decimalToMinor(value: string | number): bigint {
  const text = typeof value === 'number' ? numberToPlainString(value) : value;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new RangeError(`Not a decimal amount: ${text}`);
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  if (fraction.length > MINOR_DIGITS) {
    throw new RangeError(`Amount has sub-minor precision: ${text}`);
  }
  return (
    BigInt(match[1]) * MINOR_PER_MAJOR +
    BigInt(fraction.padEnd(MINOR_DIGITS, '0'))
  );
}

/**
 * iyzico signs prices with trailing zeros removed: "10.50" → "10.5",
 * "10.0" → "10". Applied to the raw value from the response.
 */
export function stripTrailingZeros(value: string | number): string {
  const text = typeof value === 'number' ? numberToPlainString(value) : value;
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

function numberToPlainString(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Not a decimal amount: ${value}`);
  }
  // String(1e21) is exponent notation; real prices never get near that.
  const text = String(value);
  if (/e/i.test(text)) throw new RangeError(`Amount out of range: ${value}`);
  return text;
}
