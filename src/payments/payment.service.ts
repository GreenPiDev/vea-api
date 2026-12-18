import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { minorToDecimal } from './money';
import { IyzicoClient } from './iyzico/iyzico.client';
import { responseSignature, signatureMatches } from './iyzico/iyzico-signing';
import { interpretCheckoutDetail } from './iyzico/checkout-outcome';
import { readIyzicoWebhook } from './iyzico/webhook';
import type {
  CheckoutFormDetailResponse,
  CheckoutFormInitializeRequest,
  CheckoutFormInitializeResponse,
  IyzicoAddress,
  IyzicoResponse,
} from './iyzico/iyzico.types';
import {
  PaymentProviderError,
  PaymentsNotConfiguredError,
  type CheckoutAddress,
  type CheckoutExpectation,
  type CheckoutOutcome,
  type StartCheckoutInput,
  type StartedCheckout,
  type WebhookNotice,
} from './payment.types';

export const PAYMENT_PROVIDER = 'iyzico';

// Shown on iyzico's payment page and in its panel; not user-facing in vea.
const BASKET_CATEGORY = 'Sanat Eseri';

/**
 * vea's payment provider boundary — iyzico, **standard model** (2026-12-16:
 * the platform and its one gallery are the same company, so there is no
 * seller to pay out; the marketplace model was dropped). Checkout code
 * depends only on this class and ./payment.types — nothing iyzico-specific
 * leaks out.
 *
 * Money flow: the buyer pays on iyzico's hosted checkout form (card data
 * never touches vea); the money settles into the company's iyzico merchant
 * account on iyzico's normal schedule. Delivery/release are vea-internal
 * order steps with no provider call; the commission snapshot on the offer
 * is what tells the gallery the artist's share.
 */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private readonly client: IyzicoClient | null;
  private readonly secretKey: string;
  private readonly requireWebhookSignature: boolean;

  constructor(config: ConfigService) {
    // Off until iyzico has turned on X-IYZ-SIGNATURE-V3 for the account
    // (entegrasyon@iyzico.com); set to true in production once it has.
    this.requireWebhookSignature =
      config.get<string>('IYZICO_WEBHOOK_REQUIRE_SIGNATURE') === 'true';
    const apiKey = config.get<string>('IYZICO_API_KEY');
    this.secretKey = config.get<string>('IYZICO_SECRET_KEY') ?? '';
    const baseUrl = config.get<string>('IYZICO_BASE_URL');
    this.client =
      apiKey && this.secretKey && baseUrl
        ? new IyzicoClient({ apiKey, secretKey: this.secretKey, baseUrl })
        : null;
    if (!this.client) {
      this.logger.warn(
        'IYZICO_API_KEY / IYZICO_SECRET_KEY not set — direct purchase is disabled',
      );
    }
  }

  isEnabled(): boolean {
    return this.client !== null;
  }

  async startCheckout(input: StartCheckoutInput): Promise<StartedCheckout> {
    const client = this.requireClient();
    const amount = minorToDecimal(input.amount);
    const toIyzico = (from: CheckoutAddress): IyzicoAddress => ({
      contactName: from.contactName,
      city: from.city,
      country: from.country,
      address: from.address,
      zipCode: from.zipCode,
    });
    const request: CheckoutFormInitializeRequest = {
      locale: input.locale,
      conversationId: input.reference,
      price: amount,
      paidPrice: amount,
      currency: input.currency,
      basketId: input.reference,
      paymentGroup: 'PRODUCT',
      callbackUrl: input.callbackUrl,
      // Single payment only: installments make paidPrice differ from the
      // price, which the server-side check would (rightly) refuse.
      enabledInstallments: [1],
      // High-value, one-off goods: always 3-D Secure.
      forceThreeDS: 1,
      buyer: {
        id: input.buyer.id,
        name: input.buyer.name,
        surname: input.buyer.surname,
        identityNumber: input.buyer.identityNumber,
        email: input.buyer.email,
        gsmNumber: input.buyer.phone,
        registrationAddress: input.address.address,
        city: input.address.city,
        country: input.address.country,
        zipCode: input.address.zipCode,
        ip: input.buyer.ip,
      },
      shippingAddress: toIyzico(input.address),
      billingAddress: toIyzico(input.billingAddress ?? input.address),
      basketItems: [
        {
          id: input.item.id,
          name: input.item.name,
          category1: BASKET_CATEGORY,
          itemType: 'PHYSICAL',
          price: amount,
        },
      ],
    };

    const response = await client.post<CheckoutFormInitializeResponse>(
      '/payment/iyzipos/checkoutform/initialize/auth/ecom',
      request,
    );
    if (
      response.status !== 'success' ||
      !response.token ||
      !response.paymentPageUrl
    ) {
      throw new PaymentProviderError(this.describe(response));
    }
    // Signed values: conversationId, token.
    const expected = responseSignature(
      [String(response.conversationId), response.token],
      this.secretKey,
    );
    if (!signatureMatches(expected, response.signature)) {
      throw new PaymentProviderError('checkout initialize: bad signature');
    }
    return {
      provider: PAYMENT_PROVIDER,
      token: response.token,
      paymentPageUrl: response.paymentPageUrl,
      // Seconds; 1800 in the sandbox (checked 2026-12-16).
      expiresAt:
        typeof response.tokenExpireTime === 'number'
          ? new Date(Date.now() + response.tokenExpireTime * 1000)
          : null,
    };
  }

  /** Server-side truth about a checkout, by its token. */
  async retrieveCheckout(
    token: string,
    expected: CheckoutExpectation,
  ): Promise<CheckoutOutcome> {
    const client = this.requireClient();
    const detail = await client.post<CheckoutFormDetailResponse>(
      '/payment/iyzipos/checkoutform/auth/ecom/detail',
      { locale: 'tr', conversationId: expected.reference, token },
    );
    return interpretCheckoutDetail(detail, expected, this.secretKey);
  }

  /**
   * A merchant notification (webhook) from iyzico: which checkout to look up
   * again. Rejected when payments aren't configured (nothing to verify with).
   */
  readWebhook(body: unknown, signature: string | undefined): WebhookNotice {
    if (!this.client) {
      return { kind: 'rejected', reason: 'payments not configured' };
    }
    return readIyzicoWebhook(
      body,
      signature,
      this.secretKey,
      this.requireWebhookSignature,
    );
  }

  /**
   * Give a whole payment back: same-day cancel first (no bank fee), refund
   * if the payment can no longer be cancelled.
   */
  async refundPayment(
    paymentId: string,
    amount: bigint,
    currency: string,
    ip: string,
  ): Promise<void> {
    const client = this.requireClient();
    const cancel = await client.post<IyzicoResponse>('/payment/cancel', {
      locale: 'tr',
      conversationId: paymentId,
      paymentId,
      ip,
      reason: 'OTHER',
    });
    if (cancel.status === 'success') return;

    const refund = await client.post<IyzicoResponse>('/v2/payment/refund', {
      locale: 'tr',
      conversationId: paymentId,
      paymentId,
      price: minorToDecimal(amount),
      currency,
      ip,
    });
    if (refund.status !== 'success') {
      throw new PaymentProviderError(
        `cancel: ${this.describe(cancel)}; refund: ${this.describe(refund)}`,
      );
    }
  }

  private requireClient(): IyzicoClient {
    if (!this.client) throw new PaymentsNotConfiguredError();
    return this.client;
  }

  private describe(response: IyzicoResponse): string {
    return `${response.errorCode ?? 'unknown'}: ${response.errorMessage ?? 'no message'}`;
  }
}
