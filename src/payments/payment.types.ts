// Provider-neutral shapes. Checkout code depends on these and PaymentService,
// never on iyzico's request/response types — swapping or adding a provider
// stays inside src/payments/.

export interface CheckoutAddress {
  contactName: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  zipCode?: string;
}

export interface CheckoutBuyer {
  id: string;
  name: string;
  surname: string;
  /** National id (TCKN) — required by the provider, passed through, never stored. */
  identityNumber: string;
  email: string;
  phone: string;
  ip: string;
}

export interface StartCheckoutInput {
  /** vea's own id for the payment (the Offer id) — the provider echoes it back. */
  reference: string;
  /** Minor units. */
  amount: bigint;
  currency: string;
  locale: 'tr' | 'en';
  callbackUrl: string;
  buyer: CheckoutBuyer;
  address: CheckoutAddress;
  /** Left out = the delivery address. */
  billingAddress?: CheckoutAddress;
  item: {
    id: string;
    name: string;
  };
}

export interface StartedCheckout {
  provider: string;
  token: string;
  paymentPageUrl: string;
  /** Until when the provider's payment page accepts a payment (null = unknown). */
  expiresAt: Date | null;
}

export interface CheckoutExpectation {
  reference: string;
  itemId: string;
  amount: bigint;
  currency: string;
}

export type CheckoutOutcome =
  /** Paid and cleared by fraud checks — the sale can go ahead. */
  | { kind: 'paid'; paymentId: string; itemRef: string }
  /** Paid but the provider's fraud review is still open — wait. */
  | { kind: 'review'; paymentId: string }
  /** Not paid (failed, abandoned, still open, or rejected by fraud checks). */
  | { kind: 'not_paid'; reason: string }
  /** Money moved, but not for what vea asked — refund, never sell. */
  | { kind: 'mismatch'; paymentId: string; reason: string }
  /** The response couldn't be verified — change nothing, retry later. */
  | { kind: 'untrusted'; reason: string };

export class PaymentProviderError extends Error {}
export class PaymentsNotConfiguredError extends Error {}

/** What a provider's server-to-server notification asks vea to do. */
export type WebhookNotice =
  /** Look this checkout up again (by token) — never trust the notice's status. */
  | { kind: 'checkout'; token: string; reference: string; signed: boolean }
  /** Authentic, but about something vea doesn't handle — acknowledge it. */
  | { kind: 'ignored'; reason: string }
  /** Malformed or not from the provider — don't act, don't acknowledge. */
  | { kind: 'rejected'; reason: string };
