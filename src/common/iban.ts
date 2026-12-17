// IBAN checks (ISO 13616): shape + the mod-97 check digits, which catch any
// single mistyped character and most swaps — enough to stop a buyer being
// shown, or an artist being paid to, a mistyped account.

/** "tr33 0006 1005 1978 6457 8413 26" → "TR330006100519786457841326". */
export function normalizeIban(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

const IBAN_LENGTHS: Record<string, number> = { TR: 26 };

export function isValidIban(input: string): boolean {
  const iban = normalizeIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const expected = IBAN_LENGTHS[iban.slice(0, 2)];
  if (expected && iban.length !== expected) return false;
  // Move the first 4 characters to the end, letters → 10..35, then mod 97
  // in chunks (the number is far beyond 2^53).
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const value = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of value) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder === 1;
}
