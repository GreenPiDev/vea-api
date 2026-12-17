import { isValidIban, normalizeIban } from './iban';

describe('iban', () => {
  it('normalizes spaces and case', () => {
    expect(normalizeIban(' tr33 0006 1005 1978 6457 8413 26 ')).toBe(
      'TR330006100519786457841326',
    );
  });

  it.each([
    'TR330006100519786457841326', // the standard Turkish example IBAN
    'tr33 0006 1005 1978 6457 8413 26',
    'GB82WEST12345698765432', // the standard UK example IBAN
    'DE89370400440532013000',
  ])('accepts %s', (iban) => {
    expect(isValidIban(iban)).toBe(true);
  });

  it.each([
    ['one digit mistyped', 'TR330006100519786457841327'],
    ['two digits swapped', 'TR330006100519786457841362'],
    ['Turkish IBAN of the wrong length', 'TR33000610051978645784132'],
    ['not an IBAN at all', '1234567890'],
    ['empty', ''],
  ])('rejects %s', (_, iban) => {
    expect(isValidIban(iban)).toBe(false);
  });
});
