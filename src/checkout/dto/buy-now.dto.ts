import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TrimmedText, ZipCode } from '../../common/validation/contact-fields';

export const PAYMENT_METHODS = ['CARD', 'BANK_TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const INVOICE_TYPES = ['INDIVIDUAL', 'CORPORATE'] as const;

/** Who the invoice is for and where — kept on the order (Offer.invoiceInfo). */
export class InvoiceDto {
  @IsIn(INVOICE_TYPES)
  type: (typeof INVOICE_TYPES)[number];

  /** Full name, or the company's registered title. */
  @TrimmedText(200)
  title: string;

  @ValidateIf((o: InvoiceDto) => o.type === 'CORPORATE')
  @TrimmedText(100)
  taxOffice?: string;

  // VKN (10 digits), or a sole trader's TCKN (11).
  @ValidateIf((o: InvoiceDto) => o.type === 'CORPORATE')
  @Matches(/^\d{10,11}$/)
  taxNumber?: string;

  @TrimmedText(300, 5)
  address: string;

  @TrimmedText(60)
  city: string;

  @TrimmedText(60)
  country: string;

  @IsOptional()
  @ZipCode()
  zipCode?: string;
}

// What the payment provider needs about the buyer and where the artwork goes.
// Price, currency and seller are never taken from the client — they come from
// the artwork server-side (see CheckoutService.startBuyNow).
export class BuyNowDto {
  @IsString()
  @Length(1, 60)
  name: string;

  @IsString()
  @Length(1, 60)
  surname: string;

  // CARD (iyzico's payment page) or BANK_TRANSFER (to the gallery's IBAN).
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: PaymentMethod;

  // T.C. kimlik no — required by iyzico (card only), passed through, never stored.
  @ValidateIf((o: BuyNowDto) => (o.paymentMethod ?? 'CARD') === 'CARD')
  @Matches(/^\d{11}$/)
  identityNumber?: string;

  // E.164-ish: optional +, 10–15 digits (e.g. +905551234567).
  @Matches(/^\+?\d{10,15}$/)
  phone: string;

  @IsString()
  @Length(5, 300)
  address: string;

  @IsString()
  @Length(1, 60)
  city: string;

  @IsString()
  @Length(1, 60)
  country: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9 -]{3,10}$/)
  zipCode?: string;

  // Left out = an individual invoice to the buyer at the delivery address.
  @IsOptional()
  @ValidateNested()
  @Type(() => InvoiceDto)
  invoice?: InvoiceDto;

  // Language of iyzico's payment page.
  @IsOptional()
  @IsIn(['tr', 'en'])
  locale?: 'tr' | 'en';
}
