import { interpretCheckoutDetail } from './checkout-outcome';
import { price, responseSignature } from './iyzico-signing';
import type { CheckoutFormDetailResponse } from './iyzico.types';

const SECRET = 'test-secret';
const expected = {
  reference: 'offer-1',
  itemId: 'artwork-1',
  amount: 150_050n,
  currency: 'TRY',
};

// A paid, correctly signed detail response; override fields, then re-sign
// (or not) to build each case.
function detail(
  overrides: Partial<CheckoutFormDetailResponse> = {},
  { sign = true } = {},
): CheckoutFormDetailResponse {
  const base: CheckoutFormDetailResponse = {
    status: 'success',
    paymentStatus: 'SUCCESS',
    paymentId: '22416032',
    fraudStatus: 1,
    currency: 'TRY',
    basketId: 'offer-1',
    conversationId: 'offer-1',
    // iyzico returns numbers; 1500.50 arrives as 1500.5.
    paidPrice: 1500.5,
    price: 1500.5,
    token: 'tok-1',
    itemTransactions: [{ itemId: 'artwork-1', paymentTransactionId: '9001' }],
    ...overrides,
  };
  if (sign) {
    base.signature = responseSignature(
      [
        String(base.paymentStatus),
        String(base.paymentId),
        String(base.currency),
        String(base.basketId),
        String(base.conversationId),
        price(base.paidPrice!),
        price(base.price!),
        String(base.token),
      ],
      SECRET,
    );
  }
  return base;
}

describe('interpretCheckoutDetail', () => {
  it('paid + signed + matching + fraud cleared → paid with the item ref', () => {
    expect(interpretCheckoutDetail(detail(), expected, SECRET)).toEqual({
      kind: 'paid',
      paymentId: '22416032',
      itemRef: '9001',
    });
  });

  it('accepts amounts sent as strings with trailing zeros', () => {
    const outcome = interpretCheckoutDetail(
      detail({ paidPrice: '1500.50', price: '1500.50' }),
      expected,
      SECRET,
    );
    expect(outcome.kind).toBe('paid');
  });

  it('failure response → not_paid with the provider message', () => {
    expect(
      interpretCheckoutDetail(
        { status: 'failure', errorMessage: 'Kart reddedildi' },
        expected,
        SECRET,
      ),
    ).toEqual({ kind: 'not_paid', reason: 'Kart reddedildi' });
  });

  it('payment not completed → not_paid', () => {
    const outcome = interpretCheckoutDetail(
      detail({ paymentStatus: 'FAILURE' }),
      expected,
      SECRET,
    );
    expect(outcome.kind).toBe('not_paid');
  });

  it('a tampered field breaks the signature → untrusted, never paid', () => {
    const tampered = detail();
    tampered.paidPrice = 1; // changed after signing
    expect(interpretCheckoutDetail(tampered, expected, SECRET).kind).toBe(
      'untrusted',
    );
  });

  it('wrong secret → untrusted', () => {
    expect(interpretCheckoutDetail(detail(), expected, 'other').kind).toBe(
      'untrusted',
    );
  });

  it('missing signature → untrusted', () => {
    expect(
      interpretCheckoutDetail(detail({}, { sign: false }), expected, SECRET)
        .kind,
    ).toBe('untrusted');
  });

  it.each([
    ['another basket', { basketId: 'offer-2', conversationId: 'offer-1' }],
    ['another currency', { currency: 'EUR' }],
    ['a lower amount', { paidPrice: 1500, price: 1500 }],
    ['a higher paid amount', { paidPrice: 1600.5 }],
  ])('a paid payment for %s → mismatch (refund, never sell)', (_, o) => {
    const outcome = interpretCheckoutDetail(detail(o), expected, SECRET);
    expect(outcome).toMatchObject({ kind: 'mismatch', paymentId: '22416032' });
  });

  it('no item transaction for the artwork → mismatch', () => {
    const outcome = interpretCheckoutDetail(
      detail({ itemTransactions: [] }),
      expected,
      SECRET,
    );
    expect(outcome.kind).toBe('mismatch');
  });

  it('fraud review pending → review (keep the reservation, do not sell)', () => {
    expect(
      interpretCheckoutDetail(detail({ fraudStatus: 0 }), expected, SECRET),
    ).toEqual({ kind: 'review', paymentId: '22416032' });
  });

  it('fraud rejected → not_paid', () => {
    expect(
      interpretCheckoutDetail(detail({ fraudStatus: -1 }), expected, SECRET)
        .kind,
    ).toBe('not_paid');
  });
});
