import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import {
  BANK_TRANSFER_PROVIDER,
  CheckoutService,
  PAYMENT_PAGE_GRACE_MS,
  RESERVATION_MS,
} from './checkout.service';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import { addBusinessDays } from '../common/business-days';
import { PAYMENT_REFERENCE_PATTERN } from './payment-reference';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService } from '../payments/payment.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { ExhibitionGateway } from '../realtime/exhibition.gateway';
import { MailService } from '../mail/mail.service';
import type { CheckoutOutcome } from '../payments/payment.types';
import type { BuyNowDto } from './dto/buy-now.dto';
import { RevenueService } from '../revenue/revenue.service';

const buyerId = 'user-buyer';
const sellerId = 'user-seller';
const orgId = 'org-1';

const artwork = (overrides: Record<string, unknown> = {}) => ({
  id: 'artwork-1',
  title: 'Test Artwork',
  status: 'IN_EXHIBITION',
  currency: 'TRY',
  priceAmount: 100_000n,
  shippingDays: 5,
  artistProfile: {
    userId: sellerId,
    user: {
      id: sellerId,
      organizationId: orgId,
    },
  },
  ...overrides,
});

const dto: BuyNowDto = {
  name: 'Ada',
  surname: 'Yılmaz',
  identityNumber: '74300864791',
  phone: '+905551112233',
  address: 'Moda Cad. No:1 Kadıköy',
  city: 'İstanbul',
  country: 'Turkey',
};

const offer = (overrides: Record<string, unknown> = {}) => ({
  id: 'offer-1',
  artworkId: 'artwork-1',
  buyerId,
  kind: 'BUY_NOW',
  status: 'ACCEPTED',
  amount: 100_000n,
  // A card purchase: the buyer was charged 1.022,05 TL.
  buyerFeeAmount: 2_205n,
  currency: 'TRY',
  transaction: {
    offerId: 'offer-1',
    provider: 'iyzico',
    checkoutToken: 'tok-1',
    status: 'PENDING',
  },
  ...overrides,
});

describe('CheckoutService', () => {
  type MockTable = Record<string, jest.Mock>;
  let prisma: {
    artwork: MockTable;
    user: MockTable;
    offer: MockTable;
    transaction: MockTable;
    revenueSettings: MockTable;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let payments: {
    isEnabled: jest.Mock<boolean, []>;
    startCheckout: jest.Mock;
    retrieveCheckout: jest.Mock<Promise<CheckoutOutcome>, [string, unknown]>;
    refundPayment: jest.Mock;
  };
  let notifications: { createForMany: jest.Mock };
  let realtime: { broadcastArtworkSold: jest.Mock };
  let mail: {
    sendPurchaseConfirmed: jest.Mock;
    sendNewOrder: jest.Mock;
    sendBankTransferInstructions: jest.Mock;
  };
  let bankAccounts: { findFor: jest.Mock };
  let service: CheckoutService;
  // The status a re-read inside the locked transaction sees.
  let lockedOfferStatus: string;

  beforeEach(() => {
    lockedOfferStatus = 'ACCEPTED';
    prisma = {
      artwork: { findUnique: jest.fn().mockResolvedValue(artwork()) },
      user: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: buyerId, email: 'buyer@example.com' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
      },
      offer: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'offer-1', ...args.data }),
        ),
        findUniqueOrThrow: jest.fn(() =>
          Promise.resolve({
            ...offer({ status: lockedOfferStatus }),
            artwork: artwork(),
            buyer: { email: 'buyer@example.com' },
          }),
        ),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      transaction: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      // No saved rate set: the defaults (80 %, 4.29 % + 0,25 TL, half to the buyer).
      revenueSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue(undefined),
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    payments = {
      isEnabled: jest.fn(() => true),
      startCheckout: jest.fn().mockResolvedValue({
        provider: 'iyzico',
        token: 'tok-1',
        paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=tok-1',
      }),
      retrieveCheckout: jest.fn<Promise<CheckoutOutcome>, [string, unknown]>(),
      refundPayment: jest.fn().mockResolvedValue(undefined),
    };
    notifications = { createForMany: jest.fn().mockResolvedValue(undefined) };
    realtime = { broadcastArtworkSold: jest.fn().mockResolvedValue(undefined) };
    mail = {
      sendPurchaseConfirmed: jest.fn().mockResolvedValue(undefined),
      sendNewOrder: jest.fn().mockResolvedValue(undefined),
      sendBankTransferInstructions: jest.fn().mockResolvedValue(undefined),
    };
    bankAccounts = { findFor: jest.fn().mockResolvedValue(null) };
    const organizations = new OrganizationsService(
      prisma as unknown as PrismaService,
      {} as never,
    );
    const config = {
      get: (key: string) =>
        key === 'API_PUBLIC_URL' ? 'https://api.example.com/' : undefined,
    } as unknown as ConfigService;
    service = new CheckoutService(
      prisma as unknown as PrismaService,
      payments as unknown as PaymentService,
      notifications as unknown as NotificationsService,
      organizations,
      realtime as unknown as ExhibitionGateway,
      config,
      mail as unknown as MailService,
      bankAccounts as unknown as BankAccountsService,
      new RevenueService(prisma as unknown as PrismaService),
    );
  });

  describe('getAvailability', () => {
    it('is available for a priced, unsold, unreserved artwork', async () => {
      await expect(service.getAvailability('artwork-1')).resolves.toEqual({
        available: true,
        methods: { card: true, bankTransfer: false },
        // 1.000 TL: by card + half of 4.29 % + 0,25 TL on the total.
        quote: {
          card: { buyerFee: 2205n, total: 102205n },
          bankTransfer: { total: 100_000n },
        },
      });
    });

    it.each([
      [
        'payments are off',
        () => payments.isEnabled.mockReturnValue(false),
        'PAYMENTS_DISABLED',
      ],
      [
        'it has no price',
        () =>
          prisma.artwork.findUnique.mockResolvedValue(
            artwork({ priceAmount: 0n }),
          ),
        'NOT_FOR_SALE',
      ],
      [
        'it is sold',
        () => prisma.offer.findFirst.mockResolvedValueOnce({ id: 'o' }),
        'SOLD',
      ],
      [
        'someone is paying for it',
        () =>
          prisma.offer.findFirst
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 'o' }),
        'RESERVED',
      ],
    ])('is unavailable when %s', async (_, arrange, reason) => {
      arrange();
      await expect(service.getAvailability('artwork-1')).resolves.toMatchObject(
        { available: false, reason },
      );
    });
  });

  describe('startBuyNow', () => {
    it('keeps a company invoice on the order and bills that address', async () => {
      const invoice = {
        type: 'CORPORATE' as const,
        title: 'Ada Sanat A.Ş.',
        taxOffice: 'Kadıköy',
        taxNumber: '1234567890',
        address: 'Fatura Sok. No:2',
        city: 'İstanbul',
        country: 'Türkiye',
      };
      await service.startBuyNow(
        buyerId,
        'artwork-1',
        { ...dto, invoice },
        '1.2.3.4',
      );
      const [[created]] = prisma.offer.create.mock.calls as [
        [{ data: { invoiceInfo: unknown } }],
      ];
      expect(created.data.invoiceInfo).toEqual(invoice);
      const [[started]] = payments.startCheckout.mock.calls as [
        [{ address: object; billingAddress: object }],
      ];
      expect(started.billingAddress).toMatchObject({
        contactName: invoice.title,
        address: invoice.address,
      });
      expect(started.address).toMatchObject({ address: dto.address });
    });

    it('reserves at the list price and starts the provider checkout', async () => {
      const before = Date.now();
      const result = await service.startBuyNow(
        buyerId,
        'artwork-1',
        dto,
        '85.34.78.112',
      );

      expect(result).toEqual({
        offerId: 'offer-1',
        method: 'CARD',
        paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=tok-1',
      });
      // Locked before checking for a competing reservation.
      expect(prisma.$queryRaw).toHaveBeenCalled();

      const [{ data }] = prisma.offer.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).toMatchObject({
        artworkId: 'artwork-1',
        buyerId,
        kind: 'BUY_NOW',
        status: 'ACCEPTED',
        amount: 100_000n,
        currency: 'TRY',
        // The pool (20 %); the artist gets the other 80 %.
        commissionAmount: 20_000n,
        buyerFeeAmount: 2205n,
        // The promise is kept on the order: a later edit doesn't move it.
        shippingDays: 5,
        revenueSplit: expect.objectContaining({
          version: 1,
          split: expect.objectContaining({
            method: 'CARD',
            total: '102205',
            artistShare: '80000',
          }) as unknown,
        }) as unknown,
        shippingAddress: {
          contactName: 'Ada Yılmaz',
          phone: '+905551112233',
          city: 'İstanbul',
        },
      });
      // The identity number is passed through, never stored.
      expect(
        JSON.stringify(data, (_k, v: unknown) =>
          typeof v === 'bigint' ? String(v) : v,
        ),
      ).not.toContain(dto.identityNumber);
      const deadline = (data.paymentDeadline as Date).getTime();
      expect(deadline).toBeGreaterThanOrEqual(before + RESERVATION_MS);

      expect(payments.startCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          reference: 'offer-1',
          // The buyer is charged the price + their share of the card fee.
          amount: 102205n,
          currency: 'TRY',
          callbackUrl: 'https://api.example.com/payments/iyzico/callback',
          buyer: expect.objectContaining({
            identityNumber: '74300864791',
            email: 'buyer@example.com',
            ip: '85.34.78.112',
          }) as unknown,
          // Standard model: no seller split goes to the provider.
          item: { id: 'artwork-1', name: 'Test Artwork' },
        }),
      );
      expect(prisma.transaction.create).toHaveBeenCalledWith({
        data: {
          offerId: 'offer-1',
          provider: 'iyzico',
          checkoutToken: 'tok-1',
          status: 'PENDING',
        },
      });
    });

    it('holds the reservation until the payment page closes (+ grace)', async () => {
      const pageClosesAt = new Date(Date.now() + 30 * 60_000);
      payments.startCheckout.mockResolvedValue({
        provider: 'iyzico',
        token: 'tok-1',
        paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=tok-1',
        expiresAt: pageClosesAt,
      });
      await service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4');
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: {
          paymentDeadline: new Date(
            pageClosesAt.getTime() + PAYMENT_PAGE_GRACE_MS,
          ),
        },
      });
    });

    it('refuses while payments are not configured', async () => {
      payments.isEnabled.mockReturnValue(false);
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('refuses the artist buying their own work', async () => {
      await expect(
        service.startBuyNow(sellerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('refuses an artwork without a price', async () => {
      prisma.artwork.findUnique.mockResolvedValue(artwork({ priceAmount: 0n }));
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ConflictException);
    });

    it('refuses when another reservation holds the artwork (checked under the lock)', async () => {
      prisma.offer.findFirst
        .mockResolvedValueOnce(null) // buyer's own previous attempt
        .mockResolvedValueOnce(null) // sold?
        .mockResolvedValueOnce({ id: 'other' }); // reserved?
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ConflictException);
      expect(prisma.offer.create).not.toHaveBeenCalled();
      expect(payments.startCheckout).not.toHaveBeenCalled();
    });

    it('releases the reservation when the provider refuses to start', async () => {
      payments.startCheckout.mockRejectedValue(new Error('5001: bad request'));
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(BadGatewayException);
      expect(prisma.offer.updateMany).toHaveBeenCalledWith({
        where: { id: 'offer-1', status: 'ACCEPTED' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it("settles the buyer's own unfinished attempt first and starts over", async () => {
      prisma.offer.findFirst.mockResolvedValueOnce(offer({ id: 'offer-old' }));
      payments.retrieveCheckout.mockResolvedValueOnce({
        kind: 'not_paid',
        reason: 'abandoned',
      });
      await service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4');
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-old' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(prisma.offer.create).toHaveBeenCalled();
    });

    it('never charges twice: an earlier attempt that was in fact paid wins', async () => {
      prisma.offer.findFirst.mockResolvedValueOnce(offer({ id: 'offer-old' }));
      payments.retrieveCheckout.mockResolvedValueOnce({
        kind: 'paid',
        paymentId: 'p-1',
        itemRef: 'i-1',
      });
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ConflictException);
      expect(payments.startCheckout).not.toHaveBeenCalled();
    });
  });

  describe('handleCallback', () => {
    beforeEach(() => {
      prisma.transaction.findUnique.mockResolvedValue({
        offerId: 'offer-1',
        offer: offer(),
      });
    });

    it('ignores a token vea never issued', async () => {
      prisma.transaction.findUnique.mockResolvedValue(null);
      await expect(service.handleCallback('forged')).resolves.toBeNull();
      expect(payments.retrieveCheckout).not.toHaveBeenCalled();
    });

    it('paid → PAYMENT_HELD, transaction HELD, open bids cancelled, sold broadcast', async () => {
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-1',
        itemRef: 'i-1',
      });

      await expect(service.handleCallback('tok-1')).resolves.toBe('offer-1');

      // Looked up server-side with what vea expects, not what was posted:
      // the whole amount charged, the buyer's share of the fee included.
      expect(payments.retrieveCheckout).toHaveBeenCalledWith('tok-1', {
        reference: 'offer-1',
        itemId: 'artwork-1',
        amount: 102_205n,
        currency: 'TRY',
      });
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.transaction.update).toHaveBeenCalledWith({
        where: { offerId: 'offer-1' },
        data: {
          status: 'HELD',
          providerRef: 'p-1',
          providerItemRef: 'i-1',
          heldAt: expect.any(Date) as Date,
        },
      });
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'PAYMENT_HELD' },
      });
      expect(prisma.offer.updateMany).toHaveBeenCalledWith({
        where: { artworkId: 'artwork-1', status: 'PENDING' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(realtime.broadcastArtworkSold).toHaveBeenCalledWith('artwork-1');
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [buyerId],
        'PURCHASE_COMPLETED',
        expect.objectContaining({ offerId: 'offer-1', amount: 100_000 }),
      );
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [sellerId, 'admin-1'],
        'ARTWORK_PURCHASED',
        expect.objectContaining({ offerId: 'offer-1' }),
      );
      // E-mails: the buyer's confirmation, and the new order to the artist + admins.
      expect(mail.sendPurchaseConfirmed).toHaveBeenCalledWith(
        'buyer@example.com',
        expect.objectContaining({ artworkTitle: 'Test Artwork' }),
      );
      expect(mail.sendNewOrder).toHaveBeenCalled();
    });

    it('a repeated callback for a settled sale changes nothing', async () => {
      lockedOfferStatus = 'PAYMENT_HELD';
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-1',
        itemRef: 'i-1',
      });
      await service.handleCallback('tok-1');
      expect(prisma.offer.update).not.toHaveBeenCalled();
      expect(prisma.transaction.update).not.toHaveBeenCalled();
      expect(realtime.broadcastArtworkSold).not.toHaveBeenCalled();
      expect(payments.refundPayment).not.toHaveBeenCalled();
    });

    it('not paid → reservation released, transaction FAILED', async () => {
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'not_paid',
        reason: 'Kart reddedildi',
      });
      await service.handleCallback('tok-1');
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { offerId: 'offer-1' },
        data: { status: 'FAILED', failureReason: 'Kart reddedildi' },
      });
      expect(realtime.broadcastArtworkSold).not.toHaveBeenCalled();
    });

    it('paid after the reservation was released → refunded, never sold', async () => {
      lockedOfferStatus = 'CANCELLED';
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-late',
        itemRef: 'i-1',
      });
      await service.handleCallback('tok-1');
      expect(prisma.offer.update).not.toHaveBeenCalled();
      // Everything the buyer paid goes back.
      expect(payments.refundPayment).toHaveBeenCalledWith(
        'p-late',
        102_205n,
        'TRY',
        expect.any(String),
      );
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { offerId: 'offer-1' },
        data: expect.objectContaining({
          status: 'REFUNDED',
          providerRef: 'p-late',
        }) as unknown,
      });
      expect(realtime.broadcastArtworkSold).not.toHaveBeenCalled();
    });

    it('paid a different amount → released and refunded', async () => {
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'mismatch',
        paymentId: 'p-1',
        reason: 'amount 1/1',
      });
      await service.handleCallback('tok-1');
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(payments.refundPayment).toHaveBeenCalledWith(
        'p-1',
        102_205n,
        'TRY',
        expect.any(String),
      );
    });

    it('a failed refund is recorded for manual follow-up, not lost', async () => {
      lockedOfferStatus = 'CANCELLED';
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-late',
        itemRef: 'i-1',
      });
      payments.refundPayment.mockRejectedValue(new Error('10223'));
      await expect(service.handleCallback('tok-1')).resolves.toBe('offer-1');
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { offerId: 'offer-1' },
        data: {
          providerRef: 'p-late',
          failureReason: expect.stringContaining('refund failed') as string,
        },
      });
    });

    it.each<CheckoutOutcome>([
      { kind: 'review', paymentId: 'p-1' },
      { kind: 'untrusted', reason: 'signature mismatch' },
    ])('$kind → nothing changes (retried by the sweep)', async (outcome) => {
      payments.retrieveCheckout.mockResolvedValue(outcome);
      await service.handleCallback('tok-1');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.offer.update).not.toHaveBeenCalled();
      expect(payments.refundPayment).not.toHaveBeenCalled();
    });

    it('a provider outage still redirects the buyer (no throw)', async () => {
      payments.retrieveCheckout.mockRejectedValue(new Error('timeout'));
      await expect(service.handleCallback('tok-1')).resolves.toBe('offer-1');
      expect(prisma.offer.update).not.toHaveBeenCalled();
    });
  });

  describe('handleWebhook', () => {
    const future = new Date(Date.now() + 10 * 60_000);
    const past = new Date(Date.now() - 60_000);
    const withDeadline = (paymentDeadline: Date) =>
      prisma.transaction.findUnique.mockResolvedValue({
        offerId: 'offer-1',
        offer: offer({ paymentDeadline }),
      });

    it('ignores a token vea never issued', async () => {
      prisma.transaction.findUnique.mockResolvedValue(null);
      await expect(service.handleWebhook('forged', 'offer-1')).resolves.toBe(
        false,
      );
      expect(payments.retrieveCheckout).not.toHaveBeenCalled();
    });

    it("ignores a token whose reference isn't its offer", async () => {
      withDeadline(future);
      await expect(service.handleWebhook('tok-1', 'offer-2')).resolves.toBe(
        false,
      );
      expect(payments.retrieveCheckout).not.toHaveBeenCalled();
    });

    it('paid → sold, looked up server-side', async () => {
      withDeadline(future);
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-1',
        itemRef: 'i-1',
      });
      await expect(service.handleWebhook('tok-1', 'offer-1')).resolves.toBe(
        true,
      );
      expect(payments.retrieveCheckout).toHaveBeenCalledWith(
        'tok-1',
        expect.objectContaining({ reference: 'offer-1', amount: 102_205n }),
      );
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'PAYMENT_HELD' },
      });
    });

    it('not paid before the deadline → reservation kept (buyer may retry)', async () => {
      withDeadline(future);
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'not_paid',
        reason: 'Kart reddedildi',
      });
      await service.handleWebhook('tok-1', 'offer-1');
      expect(prisma.offer.update).not.toHaveBeenCalled();
      expect(prisma.transaction.updateMany).not.toHaveBeenCalled();
    });

    it('not paid after the deadline → reservation released', async () => {
      withDeadline(past);
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'not_paid',
        reason: 'Kart reddedildi',
      });
      await service.handleWebhook('tok-1', 'offer-1');
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
    });
  });

  describe('settleExpired', () => {
    it('only looks at BUY_NOW reservations past their deadline', async () => {
      const now = new Date('2026-12-16T12:00:00Z');
      await service.settleExpired(now);
      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            kind: 'BUY_NOW',
            status: 'ACCEPTED',
            paymentDeadline: { lt: now },
          },
        }),
      );
    });

    it('releases a reservation whose checkout never started, without calling the provider', async () => {
      prisma.offer.findMany.mockResolvedValue([offer({ transaction: null })]);
      await service.settleExpired();
      expect(payments.retrieveCheckout).not.toHaveBeenCalled();
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
    });

    it('completes a paid checkout whose callback never arrived', async () => {
      prisma.offer.findMany.mockResolvedValue([offer()]);
      payments.retrieveCheckout.mockResolvedValue({
        kind: 'paid',
        paymentId: 'p-1',
        itemRef: 'i-1',
      });
      await service.settleExpired();
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'PAYMENT_HELD' },
      });
    });

    it('one failing offer does not stop the rest', async () => {
      prisma.offer.findMany.mockResolvedValue([
        offer({ id: 'offer-a' }),
        offer({ id: 'offer-b', transaction: null }),
      ]);
      payments.retrieveCheckout.mockRejectedValueOnce(new Error('timeout'));
      await expect(service.settleExpired()).resolves.toBe(2);
      expect(prisma.offer.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'offer-b' } }),
      );
    });
  });

  describe('bank transfer', () => {
    const account = {
      bankName: 'Örnek Bank',
      accountHolder: 'Galeri A.Ş.',
      iban: 'TR330006100519786457841326',
    };
    const transferDto: BuyNowDto = {
      ...dto,
      identityNumber: undefined,
      paymentMethod: 'BANK_TRANSFER',
    };
    const admin: JwtPayload = {
      sub: 'admin-1',
      email: 'a@x.com',
      role: UserRole.GALLERY_ADMIN,
      organizationId: orgId,
    };
    const transferTx = (overrides: Record<string, unknown> = {}) => ({
      offerId: 'offer-1',
      provider: BANK_TRANSFER_PROVIDER,
      paymentReference: 'VEA-ABC234',
      status: 'PENDING',
      failureReason: null,
      ...overrides,
    });

    beforeEach(() => {
      bankAccounts.findFor.mockResolvedValue(account);
      prisma.transaction.create.mockImplementation((args: { data: object }) =>
        Promise.resolve({ ...args.data }),
      );
      prisma.artwork.findUniqueOrThrow = jest.fn().mockResolvedValue(artwork());
    });

    it('is offered when the gallery has an account in the artwork currency, even without card payments', async () => {
      payments.isEnabled.mockReturnValue(false);
      await expect(service.getAvailability('artwork-1')).resolves.toEqual({
        available: true,
        methods: { card: false, bankTransfer: true },
        quote: expect.objectContaining({
          bankTransfer: { total: 100_000n },
        }) as unknown,
      });
      expect(bankAccounts.findFor).toHaveBeenCalledWith(orgId, 'TRY');
    });

    it('reserves for 2 business days, gives a payment code, tells the gallery and e-mails the buyer', async () => {
      const before = new Date();
      const result = await service.startBuyNow(
        buyerId,
        'artwork-1',
        transferDto,
        '1.2.3.4',
      );

      expect(payments.startCheckout).not.toHaveBeenCalled();
      const [{ data: created }] = prisma.offer.create.mock.calls[0] as [
        { data: { paymentDeadline: Date; status: string } },
      ];
      expect(created.status).toBe('ACCEPTED');
      const expected = addBusinessDays(before, 2).getTime();
      expect(
        Math.abs(created.paymentDeadline.getTime() - expected),
      ).toBeLessThan(5_000);

      const [{ data: tx }] = prisma.transaction.create.mock.calls[0] as [
        {
          data: { provider: string; paymentReference: string; status: string };
        },
      ];
      expect(tx.provider).toBe(BANK_TRANSFER_PROVIDER);
      expect(tx.status).toBe('PENDING');
      expect(tx.paymentReference).toMatch(PAYMENT_REFERENCE_PATTERN);

      expect(result).toMatchObject({
        offerId: 'offer-1',
        method: 'BANK_TRANSFER',
        bankTransfer: {
          iban: account.iban,
          accountHolder: account.accountHolder,
          amount: 100_000n,
          currency: 'TRY',
          reference: tx.paymentReference,
        },
      });
      expect(notifications.createForMany).toHaveBeenCalledWith(
        ['admin-1'],
        'TRANSFER_AWAITED',
        expect.objectContaining({ reference: tx.paymentReference }),
      );
      expect(mail.sendBankTransferInstructions).toHaveBeenCalledWith(
        'buyer@example.com',
        expect.objectContaining({
          iban: account.iban,
          reference: tx.paymentReference,
        }),
      );
    });

    it('is refused when the gallery has no account in that currency', async () => {
      bankAccounts.findFor.mockResolvedValue(null);
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', transferDto, '1.2.3.4'),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(prisma.offer.create).not.toHaveBeenCalled();
    });

    it('asking again shows the same pending transfer instead of a new one', async () => {
      prisma.offer.findFirst.mockResolvedValueOnce(
        offer({
          paymentDeadline: new Date('2026-12-22T12:00:00Z'),
          transaction: transferTx(),
        }),
      );
      const result = await service.startBuyNow(
        buyerId,
        'artwork-1',
        transferDto,
        '1.2.3.4',
      );
      expect(result).toMatchObject({
        method: 'BANK_TRANSFER',
        bankTransfer: { reference: 'VEA-ABC234' },
      });
      expect(prisma.offer.create).not.toHaveBeenCalled();
    });

    it('switching to card while a transfer is pending is refused (the money may be on its way)', async () => {
      prisma.offer.findFirst.mockResolvedValueOnce(
        offer({ transaction: transferTx() }),
      );
      await expect(
        service.startBuyNow(buyerId, 'artwork-1', dto, '1.2.3.4'),
      ).rejects.toThrow(ConflictException);
      expect(prisma.offer.update).not.toHaveBeenCalled();
    });

    it('the sweep releases an expired transfer without asking iyzico, and tells buyer + gallery', async () => {
      prisma.offer.findMany.mockResolvedValue([
        offer({ transaction: transferTx() }),
      ]);
      await service.settleExpired();
      expect(payments.retrieveCheckout).not.toHaveBeenCalled();
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { offerId: 'offer-1' },
        data: { status: 'FAILED', failureReason: 'expired' },
      });
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [buyerId, 'admin-1'],
        'TRANSFER_CANCELLED',
        expect.objectContaining({ reason: 'expired' }),
      );
    });

    describe('confirm (gallery admin saw the money)', () => {
      const lockedRead = (status: string, tx: Record<string, unknown>) =>
        Promise.resolve({ ...offer({ status }), transaction: transferTx(tx) });

      beforeEach(() => {
        prisma.offer.findUnique = jest.fn().mockResolvedValue({
          ...offer({ transaction: transferTx() }),
          artwork: artwork(),
        });
      });

      it('marks it paid: HELD, PAYMENT_HELD, open bids cancelled, sale announced', async () => {
        prisma.offer.findUniqueOrThrow.mockImplementationOnce(() =>
          lockedRead('ACCEPTED', {}),
        );
        await service.confirmBankTransfer('offer-1', admin);
        expect(prisma.$queryRaw).toHaveBeenCalled();
        expect(prisma.transaction.update).toHaveBeenCalledWith({
          where: { offerId: 'offer-1' },
          data: expect.objectContaining({
            status: 'HELD',
            providerRef: 'VEA-ABC234',
          }) as object,
        });
        expect(prisma.offer.update).toHaveBeenCalledWith({
          where: { id: 'offer-1' },
          data: { status: 'PAYMENT_HELD' },
        });
        expect(realtime.broadcastArtworkSold).toHaveBeenCalledWith('artwork-1');
      });

      it('accepts a late transfer after the reservation expired, if the artwork is still free', async () => {
        prisma.offer.findUniqueOrThrow.mockImplementationOnce(() =>
          lockedRead('CANCELLED', {
            status: 'FAILED',
            failureReason: 'expired',
          }),
        );
        await service.confirmBankTransfer('offer-1', admin);
        expect(prisma.offer.update).toHaveBeenCalledWith({
          where: { id: 'offer-1' },
          data: { status: 'PAYMENT_HELD' },
        });
      });

      it('refuses a late transfer when the artwork went to someone else', async () => {
        prisma.offer.findUniqueOrThrow.mockImplementationOnce(() =>
          lockedRead('CANCELLED', {
            status: 'FAILED',
            failureReason: 'expired',
          }),
        );
        prisma.offer.findFirst.mockResolvedValueOnce({ id: 'other' });
        await expect(
          service.confirmBankTransfer('offer-1', admin),
        ).rejects.toThrow(ConflictException);
        expect(prisma.offer.update).not.toHaveBeenCalled();
      });

      it('never revives one the buyer cancelled on purpose', async () => {
        prisma.offer.findUniqueOrThrow.mockImplementationOnce(() =>
          lockedRead('CANCELLED', {
            status: 'FAILED',
            failureReason: 'cancelled by buyer',
          }),
        );
        await expect(
          service.confirmBankTransfer('offer-1', admin),
        ).rejects.toThrow(ConflictException);
      });

      it('a second confirm changes nothing', async () => {
        prisma.offer.findUniqueOrThrow.mockImplementationOnce(() =>
          lockedRead('PAYMENT_HELD', { status: 'HELD' }),
        );
        await service.confirmBankTransfer('offer-1', admin);
        expect(prisma.offer.update).not.toHaveBeenCalled();
        expect(realtime.broadcastArtworkSold).not.toHaveBeenCalled();
      });

      it.each([
        [
          'the buyer',
          {
            ...admin,
            sub: buyerId,
            role: UserRole.VISITOR,
            organizationId: null,
          },
        ],
        ["another gallery's admin", { ...admin, organizationId: 'org-2' }],
      ])('404s for %s', async (_, who) => {
        await expect(
          service.confirmBankTransfer('offer-1', who),
        ).rejects.toThrow(NotFoundException);
      });

      it('404s for a card order', async () => {
        prisma.offer.findUnique = jest.fn().mockResolvedValue({
          ...offer(),
          artwork: artwork(),
        });
        await expect(
          service.confirmBankTransfer('offer-1', admin),
        ).rejects.toThrow(NotFoundException);
      });
    });

    describe('cancel', () => {
      beforeEach(() => {
        prisma.offer.findUnique = jest.fn().mockResolvedValue({
          ...offer({ transaction: transferTx() }),
          artwork: artwork(),
        });
      });

      it('the buyer releases it; buyer and gallery are told', async () => {
        await service.cancelBankTransfer('offer-1', {
          ...admin,
          sub: buyerId,
          role: UserRole.VISITOR,
          organizationId: null,
        });
        expect(prisma.offer.updateMany).toHaveBeenCalledWith({
          where: { id: 'offer-1', status: 'ACCEPTED' },
          data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
        });
        expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
          where: { offerId: 'offer-1', status: 'PENDING' },
          data: { status: 'FAILED', failureReason: 'cancelled by buyer' },
        });
        expect(notifications.createForMany).toHaveBeenCalledWith(
          [buyerId, 'admin-1'],
          'TRANSFER_CANCELLED',
          expect.objectContaining({ reason: 'buyer' }),
        );
      });

      it('refuses once it is no longer awaiting payment', async () => {
        prisma.offer.updateMany.mockResolvedValue({ count: 0 });
        await expect(
          service.cancelBankTransfer('offer-1', admin),
        ).rejects.toThrow(ConflictException);
      });
    });
  });
});
