import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from '../common/currencies';

/** TRY for one unit of each supported currency. */
export type TryRates = Record<SupportedCurrency, number>;

/** Complete rates or null: a currency without one would fall out of the ordering. */
export function toTryRates(
  rateOf: (currency: string) => number | undefined,
): TryRates | null {
  const rates: Partial<TryRates> = { TRY: 1 };
  for (const currency of SUPPORTED_CURRENCIES) {
    if (currency === 'TRY') continue;
    const rate = rateOf(currency);
    if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return null;
    rates[currency] = rate;
  }
  return rates as TryRates;
}

/**
 * Reads TCMB's daily today.xml: the selling rate, what a buyer holding TRY
 * pays. The file is flat and regular, so no XML parser is pulled in for it.
 */
export function parseTcmbRates(xml: string): TryRates | null {
  return toTryRates((currency) => {
    const block = new RegExp(
      `<Currency [^>]*CurrencyCode="${currency}"[^>]*>([\\s\\S]*?)</Currency>`,
    ).exec(xml)?.[1];
    const number = (tag: string) =>
      Number(
        new RegExp(`<${tag}>([\\d.]+)</${tag}>`).exec(block ?? '')?.[1] ?? NaN,
      );
    return number('ForexSelling') / number('Unit');
  });
}

/** Minor units in, minor units out (every supported currency has 2 decimals). */
export function convert(
  amount: number,
  from: string,
  to: string,
  rates: TryRates,
): number {
  if (from === to) return amount;
  return (
    (amount * rates[from as SupportedCurrency]) / rates[to as SupportedCurrency]
  );
}
