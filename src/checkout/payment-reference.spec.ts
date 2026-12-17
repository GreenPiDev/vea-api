import {
  PAYMENT_REFERENCE_PATTERN,
  newPaymentReference,
} from './payment-reference';

describe('newPaymentReference', () => {
  it('is VEA- plus 6 unambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      const ref = newPaymentReference();
      expect(ref).toMatch(PAYMENT_REFERENCE_PATTERN);
      expect(ref.slice(4)).not.toMatch(/[01OIL]/);
    }
  });

  it('varies', () => {
    const refs = new Set(Array.from({ length: 200 }, newPaymentReference));
    expect(refs.size).toBeGreaterThan(195);
  });
});
