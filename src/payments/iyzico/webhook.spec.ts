import { createHmac } from 'node:crypto';
import { readIyzicoWebhook } from './webhook';
import { hppWebhookSignature } from './iyzico-signing';

const secret = 'sandbox-secret';
const body = {
  paymentConversationId: 'offer-1',
  merchantId: '123456',
  token: 'tok-1',
  status: 'SUCCESS',
  iyziReferenceCode: 'ref-1',
  iyziEventType: 'CHECKOUT_FORM_AUTH',
  iyziEventTime: 1765900000000,
  iyziPaymentId: 22416035,
};

// Independent of the helper: the formula as docs.iyzico.com writes it.
const signed = (b: typeof body) =>
  createHmac('sha256', secret)
    .update(
      secret +
        b.iyziEventType +
        String(b.iyziPaymentId) +
        b.token +
        b.paymentConversationId +
        b.status,
    )
    .digest('hex');

describe('hppWebhookSignature', () => {
  it('matches the documented HPP formula', () => {
    expect(
      hppWebhookSignature(
        {
          iyziEventType: body.iyziEventType,
          iyziPaymentId: String(body.iyziPaymentId),
          token: body.token,
          paymentConversationId: body.paymentConversationId,
          status: body.status,
        },
        secret,
      ),
    ).toBe(signed(body));
  });
});

describe('readIyzicoWebhook', () => {
  it('a correctly signed checkout notice → look the checkout up', () => {
    expect(readIyzicoWebhook(body, signed(body), secret, true)).toEqual({
      kind: 'checkout',
      token: 'tok-1',
      reference: 'offer-1',
      signed: true,
    });
  });

  it('accepts an uppercase hex signature', () => {
    expect(
      readIyzicoWebhook(body, signed(body).toUpperCase(), secret, true).kind,
    ).toBe('checkout');
  });

  it('rejects a wrong signature even when signatures are optional', () => {
    const forged = signed({ ...body, status: 'FAILURE' });
    expect(readIyzicoWebhook(body, forged, secret, false)).toEqual({
      kind: 'rejected',
      reason: 'bad signature',
    });
  });

  it('rejects a tampered field', () => {
    expect(
      readIyzicoWebhook(
        { ...body, token: 'tok-2' },
        signed(body),
        secret,
        false,
      ).kind,
    ).toBe('rejected');
  });

  it('unsigned: accepted only while signatures are optional', () => {
    expect(readIyzicoWebhook(body, undefined, secret, false)).toEqual({
      kind: 'checkout',
      token: 'tok-1',
      reference: 'offer-1',
      signed: false,
    });
    expect(readIyzicoWebhook(body, undefined, secret, true)).toEqual({
      kind: 'rejected',
      reason: 'missing signature',
    });
  });

  it('ignores other event types', () => {
    const other = { ...body, iyziEventType: 'BALANCE' };
    expect(readIyzicoWebhook(other, signed(other), secret, true).kind).toBe(
      'ignored',
    );
  });

  it.each([null, 'text', {}, { ...body, token: '' }, { ...body, status: 1.5 }])(
    'rejects a malformed body %#',
    (bad) => {
      expect(readIyzicoWebhook(bad, undefined, secret, false)).toEqual({
        kind: 'rejected',
        reason: 'malformed body',
      });
    },
  );
});
