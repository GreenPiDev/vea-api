import { createHmac } from 'node:crypto';
import {
  authorizationHeader,
  price,
  responseSignature,
  signatureMatches,
} from './iyzico-signing';

describe('responseSignature', () => {
  // The worked example from iyzico's "İmza yanıtının doğrulanması" page
  // (/payment/auth response, documented sandbox secret key).
  it('matches the documented example', () => {
    const signature = responseSignature(
      [
        '22416032',
        'TRY',
        'basketId',
        'conversationId',
        price(10.5),
        price(10.5),
      ],
      'sandbox-qaIiLIxhjMgx3LSKIVvp6j17NunHOFtD',
    );
    expect(signature).toBe(
      '836c3a6c8db86c81043f2ca74edb13518b54a813f454f8dd762f0dd658610173',
    );
  });

  it('signs prices without trailing zeros', () => {
    const secret = 'secret';
    expect(responseSignature(['x', price('10.50')], secret)).toBe(
      responseSignature(['x', '10.5'], secret),
    );
  });
});

describe('signatureMatches', () => {
  it('accepts only an exact match', () => {
    expect(signatureMatches('abc', 'abc')).toBe(true);
    expect(signatureMatches('abc', 'abd')).toBe(false);
    expect(signatureMatches('abc', 'ab')).toBe(false);
    expect(signatureMatches('abc', undefined)).toBe(false);
  });
});

describe('authorizationHeader', () => {
  it('builds IYZWSv2 the way the official SDK does', () => {
    const body = JSON.stringify({ locale: 'tr', token: 't-1' });
    const header = authorizationHeader(
      'api-key',
      'secret-key',
      '/payment/iyzipos/checkoutform/auth/ecom/detail',
      body,
      'rnd123',
    );

    expect(header.startsWith('IYZWSv2 ')).toBe(true);
    const decoded = Buffer.from(header.slice(8), 'base64').toString();
    // Same formula as iyzipay-node's utils.generateHashV2.
    const expectedSignature = createHmac('sha256', 'secret-key')
      .update(
        'rnd123' + '/payment/iyzipos/checkoutform/auth/ecom/detail' + body,
      )
      .digest('hex');
    expect(decoded).toBe(
      `apiKey:api-key&randomKey:rnd123&signature:${expectedSignature}`,
    );
  });
});
