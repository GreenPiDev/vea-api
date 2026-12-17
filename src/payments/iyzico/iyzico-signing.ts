import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { stripTrailingZeros } from '../money';

// iyzico's two HMAC-SHA256 schemes, mirrored from the official iyzipay-node
// SDK (lib/utils.js, lib/IyzipayResource.js) so vea doesn't need the SDK —
// it's callback-based, untyped and pulls in postman-request.

export const IYZICO_RANDOM_HEADER = 'x-iyzi-rnd';

/** A fresh random key per request (the SDK uses hrtime + Math.random). */
export function randomKey(): string {
  return `${Date.now()}${randomBytes(6).toString('hex')}`;
}

/**
 * The `Authorization: IYZWSv2 …` header. The signature covers the random key,
 * the request path (no host, no query) and the exact JSON body sent — so the
 * caller must send `body` byte-for-byte as passed here.
 */
export function authorizationHeader(
  apiKey: string,
  secretKey: string,
  path: string,
  body: string,
  rnd: string,
): string {
  const signature = createHmac('sha256', secretKey)
    .update(rnd + path + body)
    .digest('hex');
  const params = [
    `apiKey:${apiKey}`,
    `randomKey:${rnd}`,
    `signature:${signature}`,
  ].join('&');
  return `IYZWSv2 ${Buffer.from(params).toString('base64')}`;
}

/**
 * Response signature: the listed response values joined with ":" and
 * HMAC-SHA256'd with the secret key (hex). Prices are signed without
 * trailing zeros ("10.50" → "10.5"), so pass prices through `price()`.
 */
export function responseSignature(
  values: readonly string[],
  secretKey: string,
): string {
  return createHmac('sha256', secretKey).update(values.join(':')).digest('hex');
}

export function signatureMatches(
  expected: string,
  received: string | undefined,
): boolean {
  if (!received || received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

/** A price as it appears in a signed value list. */
export function price(value: string | number): string {
  return stripTrailingZeros(value);
}

/** The fields of a checkout-form (HPP) merchant notification that are signed. */
export interface HppWebhookFields {
  iyziEventType: string;
  iyziPaymentId: string;
  token: string;
  paymentConversationId: string;
  status: string;
}

/**
 * `X-IYZ-SIGNATURE-V3` of a checkout-form (HPP format) notification, per
 * docs.iyzico.com/en/advanced/webhook: secretKey + iyziEventType +
 * iyziPaymentId + token + paymentConversationId + status, no separators,
 * HMAC-SHA256 keyed with the secret key, lowercase hex.
 */
export function hppWebhookSignature(
  fields: HppWebhookFields,
  secretKey: string,
): string {
  const message =
    secretKey +
    fields.iyziEventType +
    fields.iyziPaymentId +
    fields.token +
    fields.paymentConversationId +
    fields.status;
  return createHmac('sha256', secretKey).update(message).digest('hex');
}
