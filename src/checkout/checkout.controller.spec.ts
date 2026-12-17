import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { CheckoutController } from './checkout.controller';
import type { CheckoutService } from './checkout.service';
import type { PaymentService } from '../payments/payment.service';

describe('CheckoutController — iyzico callback', () => {
  let checkout: {
    offerIdForToken: jest.Mock;
    handleCallback: jest.Mock;
  };
  let controller: CheckoutController;
  let res: { redirect: jest.Mock };

  beforeEach(() => {
    checkout = {
      offerIdForToken: jest.fn().mockResolvedValue('offer-1'),
      handleCallback: jest.fn(),
    };
    const config = {
      get: jest.fn().mockReturnValue('https://vea.example/'),
    } as unknown as ConfigService;
    controller = new CheckoutController(
      checkout as unknown as CheckoutService,
      {} as PaymentService,
      config,
    );
    res = { redirect: jest.fn() };
  });

  it('redirects before the payment is settled, then settles', async () => {
    // A settle that never finishes (slow provider) must not hold the browser.
    checkout.handleCallback.mockReturnValue(new Promise(() => {}));
    await controller.iyzicoCallback('tok-1', res as unknown as Response);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      'https://vea.example/payment/result?offerId=offer-1',
    );
    expect(checkout.handleCallback).toHaveBeenCalledWith('tok-1');
  });

  it('a failing settle is logged, not thrown', async () => {
    checkout.handleCallback.mockRejectedValue(new Error('db down'));
    await expect(
      controller.iyzicoCallback('tok-1', res as unknown as Response),
    ).resolves.toBeUndefined();
    expect(res.redirect).toHaveBeenCalled();
  });

  it('unknown token → error page, nothing settled', async () => {
    checkout.offerIdForToken.mockResolvedValue(null);
    await controller.iyzicoCallback('forged', res as unknown as Response);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      'https://vea.example/payment/result?error=unknown',
    );
    expect(checkout.handleCallback).not.toHaveBeenCalled();
  });

  it('missing token → error page without a lookup', async () => {
    await controller.iyzicoCallback(undefined, res as unknown as Response);
    expect(checkout.offerIdForToken).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      'https://vea.example/payment/result?error=unknown',
    );
  });

  it('a lookup error still redirects', async () => {
    checkout.offerIdForToken.mockRejectedValue(new Error('db down'));
    await controller.iyzicoCallback('tok-1', res as unknown as Response);
    expect(res.redirect).toHaveBeenCalledWith(
      303,
      'https://vea.example/payment/result?error=unknown',
    );
    expect(checkout.handleCallback).not.toHaveBeenCalled();
  });
});
