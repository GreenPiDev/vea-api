// Only the fields vea sends/reads. Names match iyzico's API (and the
// official SDK's request models, lib/requests/*) exactly.

export interface IyzicoConfig {
  baseUrl: string;
  apiKey: string;
  secretKey: string;
}

export interface IyzicoResponse {
  status: 'success' | 'failure';
  errorCode?: string;
  errorMessage?: string;
  locale?: string;
  systemTime?: number;
  conversationId?: string;
  signature?: string;
}

export interface IyzicoAddress {
  contactName: string;
  city: string;
  country: string;
  address: string;
  zipCode?: string;
}

export interface IyzicoBuyer {
  id: string;
  name: string;
  surname: string;
  identityNumber: string;
  email: string;
  gsmNumber: string;
  registrationAddress: string;
  city: string;
  country: string;
  zipCode?: string;
  ip: string;
}

export interface IyzicoBasketItem {
  id: string;
  name: string;
  category1: string;
  itemType: 'PHYSICAL' | 'VIRTUAL';
  price: string;
}

export interface CheckoutFormInitializeRequest {
  locale: 'tr' | 'en';
  conversationId: string;
  price: string;
  paidPrice: string;
  currency: string;
  basketId: string;
  paymentGroup: 'PRODUCT';
  callbackUrl: string;
  enabledInstallments: number[];
  forceThreeDS: 0 | 1;
  buyer: IyzicoBuyer;
  shippingAddress: IyzicoAddress;
  billingAddress: IyzicoAddress;
  basketItems: IyzicoBasketItem[];
}

export interface CheckoutFormInitializeResponse extends IyzicoResponse {
  token?: string;
  paymentPageUrl?: string;
  tokenExpireTime?: number;
}

export interface CheckoutFormItemTransaction {
  itemId: string;
  paymentTransactionId: string;
  price?: number | string;
  paidPrice?: number | string;
}

export interface CheckoutFormDetailResponse extends IyzicoResponse {
  token?: string;
  paymentStatus?: string;
  paymentId?: string;
  fraudStatus?: number;
  price?: number | string;
  paidPrice?: number | string;
  currency?: string;
  basketId?: string;
  itemTransactions?: CheckoutFormItemTransaction[];
}
