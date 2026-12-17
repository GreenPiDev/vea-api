import { randomInt } from 'node:crypto';

// No 0/O, 1/I/L: read off a screen and typed into a bank's transfer form.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LENGTH = 6;

/** "VEA-7K3Q9P" — the bank transfer's description, to match it to the order. */
export function newPaymentReference(): string {
  let code = '';
  for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `VEA-${code}`;
}

export const PAYMENT_REFERENCE_PATTERN =
  /^VEA-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
