import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserRole, type Offer, type Transaction } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService } from '../payments/payment.service';
import type {
  CheckoutAddress,
  CheckoutOutcome,
} from '../payments/payment.types';
import { RevenueService } from '../revenue/revenue.service';
import type { PurchaseQuote } from '../revenue/revenue.service';
import { RevenueSplitError } from '../revenue/revenue-split';
import { chargedAmount } from '../revenue/charged-amount';
import {
  PAID_STATUSES,
  RESERVING_STATUSES,
  SOLD_FOR_DISPLAY_OFFER_WHERE,
} from '../offers/offer-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '../notifications/notification-types';
import { OrganizationsService } from '../organizations/organizations.service';
import { ExhibitionGateway } from '../realtime/exhibition.gateway';
import { toSafeNumber } from '../common/bigint-json';
import type { BuyNowDto, InvoiceDto } from './dto/buy-now.dto';
import { MailService } from '../mail/mail.service';
import { formatMoney } from '../orders/order-format';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import { addBusinessDays } from '../common/business-days';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { newPaymentReference } from './payment-reference';
import { BANK_TRANSFER_PROVIDER } from '../payments/providers';

/**
 * How long a "Hemen Al" reservation holds the artwork while the buyer pays —
 * until the provider's payment page closes (+ PAYMENT_PAGE_GRACE_MS), so a
 * buyer still on the page never pays for an artwork already released (that
 * would only end in an automatic refund). RESERVATION_MS covers the moments
 * before that's known, and providers that don't say.
 */
export const RESERVATION_MS = 30 * 60_000;
export const PAYMENT_PAGE_GRACE_MS = 2 * 60_000;

/** A bank-transfer reservation holds the artwork this many business days. */
export const BANK_TRANSFER_BUSINESS_DAYS = 2;
export { BANK_TRANSFER_PROVIDER };

const PURCHASABLE_STATUSES = ['LISTED', 'IN_EXHIBITION'];

export type BuyNowUnavailableReason =
  'PAYMENTS_DISABLED' | 'NOT_FOR_SALE' | 'SOLD' | 'RESERVED';

export interface BuyNowAvailability {
  available: boolean;
  reason?: BuyNowUnavailableReason;
  /** Which ways to pay are open for this artwork. */
  methods: { card: boolean; bankTransfer: boolean };
  /** What the buyer pays by each method (card adds their share of the fee). */
  quote?: PurchaseQuote;
}

export interface BankTransferInstructions {
  bankName: string;
  accountHolder: string;
  iban: string;
  /** Minor units. */
  amount: bigint;
  currency: string;
  /** Goes in the transfer's description. */
  reference: string;
  deadline: Date;
}

export type BuyNowStarted =
  | { offerId: string; method: 'CARD'; paymentPageUrl: string }
  | {
      offerId: string;
      method: 'BANK_TRANSFER';
      bankTransfer: BankTransferInstructions;
    };

type OfferWithTransaction = Offer & { transaction: Transaction | null };
type BankAccountLike = {
  bankName: string;
  accountHolder: string;
  iban: string;
};

/** "22.12.2026 15:00" in Turkey's time — for the buyer's e-mail. */
function formatTurkeyDateTime(date: Date): string {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Istanbul',
  }).format(date);
}

/** The order's copy of the invoice details; tax fields only for a company. */
function invoiceInfo(invoice: InvoiceDto): Prisma.InputJsonObject {
  const { type, title, address, city, country, zipCode } = invoice;
  return {
    type,
    title,
    ...(type === 'CORPORATE' && {
      taxOffice: invoice.taxOffice,
      taxNumber: invoice.taxNumber,
    }),
    address,
    city,
    country,
    ...(zipCode && { zipCode }),
  };
}

/** What settling a checkout did — drives side effects after the DB commit. */
type Settlement =
  | { kind: 'sold' } // just became PAYMENT_HELD
  | { kind: 'already_sold' } // an earlier callback/sweep got there first
  | { kind: 'released' } // reservation cancelled, artwork free again
  | { kind: 'unchanged' } // nothing to do, or retry later (review/unverifiable)
  | { kind: 'refund'; paymentId: string; reason: string };

/**
 * Direct purchase ("Hemen Al"). A purchase is an Offer of kind BUY_NOW at the
 * artwork's list price, created already ACCEPTED: that status is what reserves
 * the artwork (the same RESERVING_STATUSES check and Artwork row lock as
 * OffersService.accept) while the buyer pays on the provider's page. From
 * there the existing offer flow takes over (PAYMENT_HELD → DELIVERED →
 * RELEASED), so panels, notifications and the "sold" display need nothing new.
 *
 * The payment result is only ever trusted from a server-side lookup by token
 * (PaymentService.retrieveCheckout) — both from the browser callback and from
 * the expiry sweep, which also catches payments whose callback never arrived.
 * Every state change re-reads the offer under the Artwork row lock, so a
 * callback and the sweep racing on the same payment can't both act.
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly notifications: NotificationsService,
    private readonly organizations: OrganizationsService,
    private readonly exhibitionRealtime: ExhibitionGateway,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly bankAccounts: BankAccountsService,
    private readonly revenue: RevenueService,
  ) {}

  /** Whether the "Hemen Al" button should show. Public; no buyer identity. */
  async getAvailability(artworkId: string): Promise<BuyNowAvailability> {
    const artwork = await this.prisma.artwork.findUnique({
      where: { id: artworkId },
      include: { artistProfile: { include: { user: true } } },
    });
    if (!artwork || !PURCHASABLE_STATUSES.includes(artwork.status)) {
      throw new NotFoundException('Artwork not found');
    }
    const quote =
      artwork.priceAmount > 0n
        ? await this.revenue.quote(artwork.priceAmount, artwork.currency)
        : undefined;
    const methods = {
      // A price too small to carry the card fee can't be paid by card.
      card: this.payments.isEnabled() && (!quote || !!quote.card),
      bankTransfer: !!(await this.bankAccounts.findFor(
        artwork.artistProfile.user.organizationId,
        artwork.currency,
      )),
    };
    const unavailable = (reason: BuyNowUnavailableReason) => ({
      available: false,
      reason,
      methods,
    });
    if (!methods.card && !methods.bankTransfer) {
      return unavailable('PAYMENTS_DISABLED');
    }
    if (artwork.priceAmount <= 0n) return unavailable('NOT_FOR_SALE');
    const sold = await this.prisma.offer.findFirst({
      where: { artworkId, ...SOLD_FOR_DISPLAY_OFFER_WHERE },
      select: { id: true },
    });
    if (sold) return unavailable('SOLD');
    const reserved = await this.prisma.offer.findFirst({
      where: { artworkId, status: { in: RESERVING_STATUSES } },
      select: { id: true },
    });
    if (reserved) return unavailable('RESERVED');
    return { available: true, methods, quote };
  }

  async startBuyNow(
    buyerId: string,
    artworkId: string,
    dto: BuyNowDto,
    ip: string,
  ): Promise<BuyNowStarted> {
    const method = dto.paymentMethod ?? 'CARD';
    if (method === 'CARD' && !this.payments.isEnabled()) {
      throw new ServiceUnavailableException('Card payment is not available');
    }
    const artwork = await this.prisma.artwork.findUnique({
      where: { id: artworkId },
      include: { artistProfile: { include: { user: true } } },
    });
    if (!artwork || !PURCHASABLE_STATUSES.includes(artwork.status)) {
      throw new NotFoundException('Artwork not found');
    }
    if (artwork.artistProfile.userId === buyerId) {
      throw new ForbiddenException('You cannot buy your own artwork');
    }
    if (artwork.priceAmount <= 0n) {
      throw new ConflictException('This artwork cannot be bought directly');
    }
    const bankAccount =
      method === 'BANK_TRANSFER'
        ? await this.bankAccounts.findFor(
            artwork.artistProfile.user.organizationId,
            artwork.currency,
          )
        : null;
    if (method === 'BANK_TRANSFER' && !bankAccount) {
      throw new ServiceUnavailableException(
        'Bank transfer is not available for this artwork',
      );
    }
    const buyer = await this.prisma.user.findUniqueOrThrow({
      where: { id: buyerId },
    });

    // The buyer's own earlier, unfinished attempt (closed tab, back button)
    // would block them until it runs out.
    const previous = await this.prisma.offer.findFirst({
      where: { artworkId, buyerId, kind: 'BUY_NOW', status: 'ACCEPTED' },
      include: { transaction: true },
    });
    if (previous?.transaction?.provider === BANK_TRANSFER_PROVIDER) {
      // A transfer may already be on its way: never drop it silently.
      // Asking again shows the same instructions; switching to card means
      // cancelling the transfer first (Siparişlerim).
      if (method === 'BANK_TRANSFER' && bankAccount) {
        return {
          offerId: previous.id,
          method,
          bankTransfer: this.instructions(previous, bankAccount),
        };
      }
      throw new ConflictException(
        'You have a pending bank transfer for this artwork',
      );
    }
    if (previous) {
      // A card checkout: settle it first — if it was in fact paid, that's
      // their purchase, not a reason to charge them twice.
      if ((await this.settleWithProvider(previous)) === 'sold') {
        throw new ConflictException('You have already bought this artwork');
      }
    }

    const amount = artwork.priceAmount;
    // The split at today's rates, kept on the order: the buyer's total, the
    // artist's share and the pool never change after the purchase.
    let revenue: Awaited<ReturnType<RevenueService['splitFor']>>;
    try {
      revenue = await this.revenue.splitFor(amount, artwork.currency, method);
    } catch (error) {
      if (error instanceof RevenueSplitError) {
        throw new ConflictException('This artwork cannot be bought directly');
      }
      throw error;
    }
    const charged = revenue.split.total;
    const address: CheckoutAddress = {
      contactName: `${dto.name} ${dto.surname}`,
      phone: dto.phone,
      address: dto.address,
      city: dto.city,
      country: dto.country,
      ...(dto.zipCode && { zipCode: dto.zipCode }),
    };

    const invoice = dto.invoice && invoiceInfo(dto.invoice);

    const offer = await this.prisma.$transaction(async (tx) => {
      // Same lock as OffersService.accept: a concurrent accept or purchase on
      // this artwork waits here, then sees this reservation and is refused.
      await tx.$queryRaw`SELECT id FROM "Artwork" WHERE id = ${artworkId} FOR UPDATE`;
      const sold = await tx.offer.findFirst({
        where: { artworkId, ...SOLD_FOR_DISPLAY_OFFER_WHERE },
        select: { id: true },
      });
      if (sold)
        throw new ConflictException('This artwork has already been sold');
      const reserved = await tx.offer.findFirst({
        where: { artworkId, status: { in: RESERVING_STATUSES } },
        select: { id: true },
      });
      if (reserved) {
        throw new ConflictException(
          'Someone is already buying this artwork, try again in a few minutes',
        );
      }
      const now = new Date();
      return tx.offer.create({
        data: {
          artworkId,
          buyerId,
          kind: 'BUY_NOW',
          status: 'ACCEPTED',
          amount,
          currency: artwork.currency,
          respondedAt: now,
          paymentDeadline:
            method === 'BANK_TRANSFER'
              ? addBusinessDays(now, BANK_TRANSFER_BUSINESS_DAYS)
              : new Date(now.getTime() + RESERVATION_MS),
          // The gallery pays the artist (amount − commission) — the
          // commission is the pool, before the card fee.
          commissionAmount: revenue.split.pool,
          buyerFeeAmount: revenue.split.buyerFee,
          revenueSplit: { ...revenue.snapshot },
          shippingAddress: { ...address },
          ...(invoice && { invoiceInfo: invoice }),
          // The seller's ship-by deadline counts from the payment with the
          // days promised now — a later edit of the artwork doesn't move it.
          shippingDays: artwork.shippingDays,
        },
      });
    });

    if (method === 'BANK_TRANSFER' && bankAccount) {
      return this.startBankTransfer(offer, bankAccount, buyer.email);
    }

    let started: Awaited<ReturnType<PaymentService['startCheckout']>>;
    try {
      started = await this.payments.startCheckout({
        reference: offer.id,
        amount: charged,
        currency: artwork.currency,
        locale: dto.locale ?? 'tr',
        callbackUrl: this.callbackUrl(),
        buyer: {
          id: buyerId,
          name: dto.name,
          surname: dto.surname,
          // Required for CARD by BuyNowDto's ValidateIf.
          identityNumber: dto.identityNumber ?? '',
          email: buyer.email,
          phone: dto.phone,
          ip,
        },
        address,
        ...(dto.invoice && {
          billingAddress: {
            contactName: dto.invoice.title,
            phone: dto.phone,
            address: dto.invoice.address,
            city: dto.invoice.city,
            country: dto.invoice.country,
            zipCode: dto.invoice.zipCode,
          },
        }),
        item: { id: artwork.id, name: artwork.title },
      });
    } catch (error) {
      this.logger.error(
        `Checkout start failed for offer ${offer.id}: ${(error as Error).message}`,
      );
      await this.releaseReservation(offer.id, 'checkout start failed');
      throw new BadGatewayException('The payment could not be started');
    }

    await this.prisma.transaction.create({
      data: {
        offerId: offer.id,
        provider: started.provider,
        checkoutToken: started.token,
        status: 'PENDING',
      },
    });
    if (started.expiresAt) {
      await this.prisma.offer.update({
        where: { id: offer.id },
        data: {
          paymentDeadline: new Date(
            started.expiresAt.getTime() + PAYMENT_PAGE_GRACE_MS,
          ),
        },
      });
    }
    return {
      offerId: offer.id,
      method: 'CARD',
      paymentPageUrl: started.paymentPageUrl,
    };
  }

  /** The transaction with a fresh payment code, then the buyer's instructions. */
  private async startBankTransfer(
    offer: Offer,
    account: BankAccountLike,
    buyerEmail: string,
  ): Promise<BuyNowStarted> {
    let transaction: Transaction | null = null;
    // The code is unique in the DB; a collision (1 in ~10^9) just retries.
    for (let attempt = 0; attempt < 5 && !transaction; attempt++) {
      try {
        transaction = await this.prisma.transaction.create({
          data: {
            offerId: offer.id,
            provider: BANK_TRANSFER_PROVIDER,
            paymentReference: newPaymentReference(),
            status: 'PENDING',
          },
        });
      } catch (error) {
        const collision =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002';
        if (!collision) throw error;
      }
    }
    if (!transaction) {
      await this.releaseReservation(offer.id, 'no payment reference');
      throw new ServiceUnavailableException('Please try again');
    }

    const withTx = { ...offer, transaction };
    const bankTransfer = this.instructions(withTx, account);
    const artwork = await this.prisma.artwork.findUniqueOrThrow({
      where: { id: offer.artworkId },
      include: { artistProfile: { include: { user: true } } },
    });
    await this.notifications.createForMany(
      await this.organizations.getOrgAdminUserIds(
        artwork.artistProfile.user.organizationId,
      ),
      NOTIFICATION_TYPES.TransferAwaited,
      {
        offerId: offer.id,
        artworkId: offer.artworkId,
        artworkTitle: artwork.title,
        amount: toSafeNumber(offer.amount),
        currency: offer.currency,
        reference: bankTransfer.reference,
      },
    );
    await this.mail.sendBankTransferInstructions(buyerEmail, {
      artworkTitle: artwork.title,
      amount: formatMoney(offer.amount, offer.currency),
      link: `${this.frontendUrl()}/dashboard`,
      bankName: account.bankName,
      accountHolder: account.accountHolder,
      iban: account.iban,
      reference: bankTransfer.reference,
      deadline: formatTurkeyDateTime(bankTransfer.deadline),
    });
    return { offerId: offer.id, method: 'BANK_TRANSFER', bankTransfer };
  }

  private instructions(
    offer: OfferWithTransaction,
    account: BankAccountLike,
  ): BankTransferInstructions {
    return {
      bankName: account.bankName,
      accountHolder: account.accountHolder,
      iban: account.iban,
      amount: chargedAmount(offer),
      currency: offer.currency,
      reference: offer.transaction?.paymentReference ?? '',
      deadline: offer.paymentDeadline ?? new Date(),
    };
  }

  /**
   * A gallery admin saw the transfer arrive: the purchase is paid. Accepted
   * even after the reservation ran out (a transfer made on the last evening
   * is often seen the next morning) — as long as the artwork hasn't gone to
   * someone else meanwhile; then the money has to go back by bank.
   */
  async confirmBankTransfer(offerId: string, actor: JwtPayload) {
    const offer = await this.getBankTransferOffer(offerId, actor, 'gallery');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Artwork" WHERE id = ${offer.artworkId} FOR UPDATE`;
      const current = await tx.offer.findUniqueOrThrow({
        where: { id: offerId },
        include: { transaction: true },
      });
      if (PAID_STATUSES.includes(current.status)) return 'already' as const;

      // Only a reservation that ran out — not one the buyer or the gallery
      // cancelled on purpose.
      const expiredUnpaid =
        current.status === 'CANCELLED' &&
        current.transaction?.status === 'FAILED' &&
        current.transaction.failureReason === 'expired';
      if (current.status !== 'ACCEPTED' && !expiredUnpaid) {
        throw new ConflictException('This order cannot be confirmed');
      }
      if (expiredUnpaid) {
        const taken = await tx.offer.findFirst({
          where: {
            artworkId: offer.artworkId,
            id: { not: offerId },
            OR: [
              { status: { in: RESERVING_STATUSES } },
              SOLD_FOR_DISPLAY_OFFER_WHERE,
            ],
          },
          select: { id: true },
        });
        if (taken) {
          throw new ConflictException(
            'The reservation ended and the artwork went to another buyer — refund this transfer by bank',
          );
        }
      }
      const now = new Date();
      await tx.transaction.update({
        where: { offerId },
        data: {
          status: 'HELD',
          heldAt: now,
          providerRef: current.transaction?.paymentReference,
          failureReason: null,
        },
      });
      // ACCEPTED → PAYMENT_HELD, or (late transfer) back from the expiry's
      // CANCELLED — the one place a cancelled offer is revived, under the
      // lock and only while nobody else holds the artwork.
      await tx.offer.update({
        where: { id: offerId },
        data: { status: 'PAYMENT_HELD' },
      });
      await tx.offer.updateMany({
        where: { artworkId: offer.artworkId, status: 'PENDING' },
        data: { status: 'CANCELLED', respondedAt: now },
      });
      return 'sold' as const;
    });
    if (result === 'sold') await this.afterSale(offerId);
    return { offerId, status: 'PAYMENT_HELD' as const };
  }

  /** The buyer (changed their mind) or a gallery admin drops a transfer that hasn't arrived. */
  async cancelBankTransfer(offerId: string, actor: JwtPayload) {
    const offer = await this.getBankTransferOffer(offerId, actor, 'either');
    const cancelled = await this.prisma.offer.updateMany({
      where: { id: offerId, status: 'ACCEPTED' },
      data: { status: 'CANCELLED', respondedAt: new Date() },
    });
    if (cancelled.count === 0) {
      throw new ConflictException('This order is no longer awaiting payment');
    }
    const byBuyer = offer.buyerId === actor.sub;
    await this.prisma.transaction.updateMany({
      where: { offerId, status: 'PENDING' },
      data: {
        status: 'FAILED',
        failureReason: byBuyer ? 'cancelled by buyer' : 'cancelled by gallery',
      },
    });
    await this.notifyTransferCancelled(offerId, byBuyer ? 'buyer' : 'gallery');
    return { offerId, status: 'CANCELLED' as const };
  }

  private async getBankTransferOffer(
    offerId: string,
    actor: JwtPayload,
    who: 'gallery' | 'either',
  ) {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      include: {
        transaction: true,
        artwork: { include: { artistProfile: { include: { user: true } } } },
      },
    });
    if (!offer || offer.transaction?.provider !== BANK_TRANSFER_PROVIDER) {
      throw new NotFoundException('Order not found');
    }
    const isGalleryAdmin =
      actor.role === UserRole.GALLERY_ADMIN &&
      !!actor.organizationId &&
      actor.organizationId === offer.artwork.artistProfile.user.organizationId;
    const isBuyer = offer.buyerId === actor.sub;
    if (!isGalleryAdmin && !(who === 'either' && isBuyer)) {
      throw new NotFoundException('Order not found');
    }
    return offer;
  }

  private async notifyTransferCancelled(
    offerId: string,
    reason: 'expired' | 'buyer' | 'gallery',
  ) {
    const offer = await this.prisma.offer.findUniqueOrThrow({
      where: { id: offerId },
      include: {
        artwork: { include: { artistProfile: { include: { user: true } } } },
      },
    });
    await this.notifications.createForMany(
      [
        offer.buyerId,
        ...(await this.organizations.getOrgAdminUserIds(
          offer.artwork.artistProfile.user.organizationId,
        )),
      ],
      NOTIFICATION_TYPES.TransferCancelled,
      {
        offerId,
        artworkId: offer.artworkId,
        artworkTitle: offer.artwork.title,
        reason,
      },
    );
  }

  /**
   * The offer a checkout token belongs to, or null for a token vea never
   * issued. A plain lookup — no provider call — so the browser callback can
   * redirect right away and settle afterwards (handleCallback).
   */
  async offerIdForToken(token: string): Promise<string | null> {
    const transaction = await this.prisma.transaction.findUnique({
      where: { checkoutToken: token },
      select: { offerId: true },
    });
    return transaction?.offerId ?? null;
  }

  /**
   * The provider redirected the buyer's browser back with a checkout token.
   * Returns the offer id to show the result page for, or null for a token
   * vea never issued. Never throws for a provider problem — the buyer is
   * redirected either way and the result page reads the offer's state.
   */
  async handleCallback(token: string): Promise<string | null> {
    const transaction = await this.prisma.transaction.findUnique({
      where: { checkoutToken: token },
      include: { offer: { include: { transaction: true } } },
    });
    if (!transaction) return null;
    try {
      await this.settleWithProvider(transaction.offer);
    } catch (error) {
      // Left as is; the expiry sweep looks it up again.
      this.logger.error(
        `Callback settle failed for offer ${transaction.offerId}: ${(error as Error).message}`,
      );
    }
    return transaction.offerId;
  }

  /**
   * iyzico's merchant notification (webhook) for a checkout. Like the
   * callback, it only says which checkout to look up again — but the buyer
   * may still be on iyzico's page (a failed card can be retried with another
   * one), so an unpaid result releases nothing before the deadline; the
   * sweep does that. Returns false for a token vea never issued or one whose
   * reference doesn't match it.
   */
  async handleWebhook(token: string, reference: string): Promise<boolean> {
    const transaction = await this.prisma.transaction.findUnique({
      where: { checkoutToken: token },
      include: { offer: { include: { transaction: true } } },
    });
    if (!transaction || transaction.offerId !== reference) return false;
    const deadline = transaction.offer.paymentDeadline;
    await this.settleWithProvider(transaction.offer, {
      releaseUnpaid: !deadline || deadline < new Date(),
    });
    return true;
  }

  /**
   * Sweep: every BUY_NOW reservation past its deadline is looked up at the
   * provider once more — paid ones are completed (callback lost), unpaid ones
   * released. Returns how many were looked at.
   */
  async settleExpired(now = new Date()): Promise<number> {
    const expired = await this.prisma.offer.findMany({
      where: {
        kind: 'BUY_NOW',
        status: 'ACCEPTED',
        paymentDeadline: { lt: now },
      },
      include: { transaction: true },
      take: 50,
    });
    for (const offer of expired) {
      try {
        await this.settleWithProvider(offer);
      } catch (error) {
        this.logger.error(
          `Expiry settle failed for offer ${offer.id}: ${(error as Error).message}`,
        );
      }
    }
    return expired.length;
  }

  /**
   * Looks the offer's checkout up at the provider and applies the result: a
   * checkout that isn't paid by the time this runs (callback returned, buyer
   * started over, or deadline passed) releases the reservation. Returns
   * 'sold' when this offer has (now or already) paid for the artwork.
   */
  private async settleWithProvider(
    offer: OfferWithTransaction,
    { releaseUnpaid = true }: { releaseUnpaid?: boolean } = {},
  ): Promise<'sold' | 'not_sold'> {
    const isTransfer = offer.transaction?.provider === BANK_TRANSFER_PROVIDER;
    const token = offer.transaction?.checkoutToken;
    const outcome: CheckoutOutcome = isTransfer
      ? // Only a gallery admin can say a transfer arrived; reaching here
        // (the sweep, past the deadline) means it didn't in time.
        { kind: 'not_paid', reason: 'expired' }
      : token
        ? await this.payments.retrieveCheckout(token, {
            reference: offer.id,
            itemId: offer.artworkId,
            amount: chargedAmount(offer),
            currency: offer.currency,
          })
        : { kind: 'not_paid', reason: 'checkout never started' };

    // Not paid yet, and the caller mustn't cut the buyer off: leave it.
    if (outcome.kind === 'not_paid' && !releaseUnpaid) return 'not_sold';

    const settlement = await this.applyOutcome(
      offer.id,
      offer.artworkId,
      outcome,
    );

    switch (settlement.kind) {
      case 'sold':
        await this.afterSale(offer.id);
        return 'sold';
      case 'already_sold':
        return 'sold';
      case 'refund':
        await this.refund(offer, settlement.paymentId, settlement.reason);
        return 'not_sold';
      case 'released':
        if (isTransfer) await this.notifyTransferCancelled(offer.id, 'expired');
        return 'not_sold';
      default:
        return 'not_sold';
    }
  }

  /** The state change for one outcome, under the Artwork row lock. */
  private applyOutcome(
    offerId: string,
    artworkId: string,
    outcome: CheckoutOutcome,
  ): Promise<Settlement> {
    if (outcome.kind === 'review' || outcome.kind === 'untrusted') {
      if (outcome.kind === 'untrusted') {
        this.logger.error(
          `Unverifiable checkout result for offer ${offerId}: ${outcome.reason}`,
        );
      }
      return Promise.resolve({ kind: 'unchanged' });
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Artwork" WHERE id = ${artworkId} FOR UPDATE`;
      const offer = await tx.offer.findUniqueOrThrow({
        where: { id: offerId },
      });
      const now = new Date();

      if (outcome.kind === 'paid') {
        if (offer.status === 'ACCEPTED') {
          await tx.transaction.update({
            where: { offerId },
            data: {
              status: 'HELD',
              providerRef: outcome.paymentId,
              providerItemRef: outcome.itemRef,
              heldAt: now,
            },
          });
          await tx.offer.update({
            where: { id: offerId },
            data: { status: 'PAYMENT_HELD' },
          });
          // Same as OffersService.accept: every still-open bid is now moot.
          await tx.offer.updateMany({
            where: { artworkId, status: 'PENDING' },
            data: { status: 'CANCELLED', respondedAt: now },
          });
          return { kind: 'sold' };
        }
        if (PAID_STATUSES.includes(offer.status)) {
          return { kind: 'already_sold' };
        }
        // Paid after the reservation was released (or a second payment on
        // the same offer) — the artwork may be someone else's by now.
        return {
          kind: 'refund',
          paymentId: outcome.paymentId,
          reason: 'paid after the reservation ended',
        };
      }

      // not_paid / mismatch: release the reservation if it's still held.
      if (offer.status === 'ACCEPTED') {
        await tx.offer.update({
          where: { id: offerId },
          data: { status: 'CANCELLED', respondedAt: now },
        });
        await tx.transaction.updateMany({
          where: { offerId },
          data: { status: 'FAILED', failureReason: outcome.reason },
        });
      }
      if (outcome.kind === 'mismatch') {
        return {
          kind: 'refund',
          paymentId: outcome.paymentId,
          reason: `payment mismatch: ${outcome.reason}`,
        };
      }
      return offer.status === 'ACCEPTED'
        ? { kind: 'released' }
        : { kind: 'unchanged' };
    });
  }

  private async releaseReservation(offerId: string, reason: string) {
    await this.prisma.offer.updateMany({
      where: { id: offerId, status: 'ACCEPTED' },
      data: { status: 'CANCELLED', respondedAt: new Date() },
    });
    await this.prisma.transaction.updateMany({
      where: { offerId, status: 'PENDING' },
      data: { status: 'FAILED', failureReason: reason },
    });
  }

  private async refund(
    offer: OfferWithTransaction,
    paymentId: string,
    reason: string,
  ) {
    try {
      await this.payments.refundPayment(
        paymentId,
        chargedAmount(offer),
        offer.currency,
        // The provider wants an IP for the request; this one is the server's.
        '127.0.0.1',
      );
      await this.prisma.transaction.updateMany({
        where: { offerId: offer.id },
        data: {
          status: 'REFUNDED',
          providerRef: paymentId,
          failureReason: reason,
        },
      });
      this.logger.warn(
        `Refunded payment ${paymentId} (offer ${offer.id}): ${reason}`,
      );
    } catch (error) {
      // Money taken for nothing and the refund failed: needs a human.
      this.logger.error(
        `MANUAL REFUND NEEDED — payment ${paymentId}, offer ${offer.id}: ${reason}; ${(error as Error).message}`,
      );
      await this.prisma.transaction.updateMany({
        where: { offerId: offer.id },
        data: {
          providerRef: paymentId,
          failureReason: `${reason}; refund failed: ${(error as Error).message}`,
        },
      });
    }
  }

  private async afterSale(offerId: string) {
    const offer = await this.prisma.offer.findUniqueOrThrow({
      where: { id: offerId },
      include: {
        buyer: { select: { email: true } },
        artwork: { include: { artistProfile: { include: { user: true } } } },
      },
    });
    // After the commit, so nobody is told "sold" for a rolled-back sale.
    await this.exhibitionRealtime.broadcastArtworkSold(offer.artworkId);
    const payload = {
      offerId: offer.id,
      artworkId: offer.artworkId,
      artworkTitle: offer.artwork.title,
      amount: toSafeNumber(offer.amount),
      currency: offer.currency,
    };
    await this.notifications.createForMany(
      [offer.buyerId],
      NOTIFICATION_TYPES.PurchaseCompleted,
      payload,
    );
    const sellerSide = [
      offer.artwork.artistProfile.userId,
      ...(await this.organizations.getOrgAdminUserIds(
        offer.artwork.artistProfile.user.organizationId,
      )),
    ];
    await this.notifications.createForMany(
      sellerSide,
      NOTIFICATION_TYPES.ArtworkPurchased,
      payload,
    );

    const mailInfo = {
      artworkTitle: offer.artwork.title,
      amount: formatMoney(offer.amount, offer.currency),
      link: `${this.frontendUrl()}/dashboard`,
    };
    // The buyer's receipt shows what they were charged (card: + their share of the fee).
    await this.mail.sendPurchaseConfirmed(offer.buyer.email, {
      ...mailInfo,
      amount: formatMoney(chargedAmount(offer), offer.currency),
    });
    const sellerEmails = await this.prisma.user.findMany({
      where: { id: { in: sellerSide } },
      select: { email: true },
    });
    await this.mail.sendNewOrder(
      sellerEmails.map((u) => u.email),
      mailInfo,
    );
  }

  private frontendUrl(): string {
    return (
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
  }

  private callbackUrl(): string {
    const base =
      this.config.get<string>('API_PUBLIC_URL') ?? 'http://localhost:3000';
    return `${base.replace(/\/+$/, '')}/payments/iyzico/callback`;
  }
}
