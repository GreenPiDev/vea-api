import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { DELIVERY_AUTO_CONFIRM_DAYS, OrdersService } from './orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService } from '../payments/payment.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { MailService } from '../mail/mail.service';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import { Prisma } from '@prisma/client';
import {
  calculateRevenueSplit,
  toRevenueSnapshot,
} from '../revenue/revenue-split';
import { DEFAULT_REVENUE_RATES } from '../revenue/revenue-defaults';

const buyerId = 'user-buyer';
const artistId = 'user-artist';
const orgId = 'org-1';

const actor = (
  sub: string,
  role: UserRole,
  organizationId: string | null = null,
): JwtPayload => ({ sub, email: `${sub}@x.com`, role, organizationId });

const artist = actor(artistId, UserRole.SELLER, orgId);
const admin = actor('user-admin', UserRole.GALLERY_ADMIN, orgId);
const otherAdmin = actor('user-admin-2', UserRole.GALLERY_ADMIN, 'org-2');
const stranger = actor('user-x', UserRole.VISITOR);

const shippedAt = new Date('2026-12-01T10:00:00Z');
const firstPage = { page: 1, pageSize: 20 };

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 'order-1',
  kind: 'BUY_NOW',
  status: 'PAYMENT_HELD',
  buyerId,
  artworkId: 'artwork-1',
  amount: 1_500_000n,
  currency: 'TRY',
  commissionAmount: 225_000n,
  createdAt: new Date('2026-11-30T10:00:00Z'),
  shippingAddress: { contactName: 'Ada Yılmaz', city: 'İstanbul' },
  artwork: {
    id: 'artwork-1',
    title: 'Test Artwork',
    imageUrl: 'https://img/1.webp',
    artistDisplayName: 'Ressam',
    artistProfile: {
      userId: artistId,
      displayName: 'Profil Adı',
      payoutAccountHolder: 'Ressam Kişi',
      payoutIban: 'TR330006100519786457841326',
      user: { organizationId: orgId, email: 'artist@example.com' },
    },
  },
  buyer: { id: buyerId, email: 'buyer@example.com', name: 'Ada' },
  shipment: null,
  payout: null,
  transaction: {
    status: 'HELD',
    provider: 'iyzico',
    providerRef: 'pay-1',
    heldAt: new Date('2026-11-30T10:01:00Z'),
    paymentReference: null,
  },
  ...overrides,
});

const shipped = () =>
  order({
    status: 'SHIPPED',
    shipment: {
      carrier: 'YURTICI',
      trackingNumber: 'ABC123',
      shippedAt,
      deliveredAt: null,
      deliveryConfirmation: null,
    },
  });

describe('OrdersService', () => {
  type MockTable = Record<string, jest.Mock>;
  let prisma: {
    offer: MockTable;
    shipment: MockTable;
    transaction: MockTable;
    artwork: MockTable;
    artistPayout: MockTable;
    user: MockTable;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let payments: { refundPayment: jest.Mock };
  let notifications: { createForMany: jest.Mock };
  let mail: {
    sendOrderShipped: jest.Mock;
    sendOrderRefunded: jest.Mock;
    sendArtistPaid: jest.Mock;
  };
  let bankAccounts: { findFor: jest.Mock };
  let service: OrdersService;

  beforeEach(() => {
    prisma = {
      offer: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn().mockResolvedValue(order()),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ status: 'PAYMENT_HELD' }),
        update: jest.fn().mockResolvedValue({ artworkId: 'artwork-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      shipment: {
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
      },
      transaction: {
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      artwork: { update: jest.fn().mockResolvedValue({}) },
      artistPayout: { create: jest.fn().mockResolvedValue({}) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'user-admin' }]) },
      $queryRaw: jest.fn().mockResolvedValue(undefined),
      // Both forms: interactive (callback) and batch (array of queries).
      $transaction: jest.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (tx: unknown) => unknown)(prisma),
      ),
    };
    payments = { refundPayment: jest.fn().mockResolvedValue(undefined) };
    notifications = { createForMany: jest.fn().mockResolvedValue(undefined) };
    mail = {
      sendOrderShipped: jest.fn().mockResolvedValue(undefined),
      sendOrderRefunded: jest.fn().mockResolvedValue(undefined),
      sendArtistPaid: jest.fn().mockResolvedValue(undefined),
    };
    bankAccounts = { findFor: jest.fn().mockResolvedValue(null) };
    const config = {
      get: (key: string) =>
        key === 'FRONTEND_URL' ? 'https://www.example.com/' : undefined,
    } as unknown as ConfigService;
    service = new OrdersService(
      prisma as unknown as PrismaService,
      payments as unknown as PaymentService,
      notifications as unknown as NotificationsService,
      new OrganizationsService(prisma as unknown as PrismaService, {} as never),
      mail as unknown as MailService,
      config,
      bankAccounts as unknown as BankAccountsService,
    );
  });

  describe('lists', () => {
    it('buyer: every purchase that took money, without seller-only fields', async () => {
      prisma.offer.findMany.mockResolvedValue([shipped()]);
      const [view] = (await service.listMine(buyerId, firstPage)).items;

      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            buyerId,
            transaction: {
              OR: [
                { status: { in: ['HELD', 'RELEASED', 'REFUNDED'] } },
                { provider: 'bank_transfer', status: 'PENDING' },
              ],
            },
            AND: [],
          },
        }),
      );
      expect(view).not.toHaveProperty('buyer');
      expect(view).not.toHaveProperty('commissionAmount');
      expect(view.artwork.artistName).toBe('Ressam');
      expect(view.shipment).toMatchObject({
        carrierName: 'Yurtiçi Kargo',
        trackingNumber: 'ABC123',
        trackingUrl: expect.stringContaining('ABC123') as string,
      });
      expect(view.autoDeliveryAt).toEqual(
        new Date(shippedAt.getTime() + DELIVERY_AUTO_CONFIRM_DAYS * 86_400_000),
      );
    });

    it('artist: own sales that were really paid, with who/where to ship', async () => {
      prisma.offer.findMany.mockResolvedValue([order()]);
      const [view] = (await service.listSales(artistId, firstPage)).items;

      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            artwork: { artistProfile: { userId: artistId } },
            transaction: { heldAt: { not: null } },
            AND: [],
          },
        }),
      );
      expect(view).toMatchObject({
        buyer: { email: 'buyer@example.com', name: 'Ada' },
        shippingAddress: { contactName: 'Ada Yılmaz' },
        commissionAmount: 225_000n,
        shipment: null,
        autoDeliveryAt: null,
      });
    });

    it('gallery: every sale of its artists, and the transfers to watch for', async () => {
      await service.listOrganization(orgId, firstPage);
      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            artwork: { artistProfile: { user: { organizationId: orgId } } },
            transaction: {
              OR: [
                { heldAt: { not: null } },
                { provider: 'bank_transfer', status: 'PENDING' },
              ],
            },
            AND: [],
          },
        }),
      );
    });

    it('pages newest first and returns the total', async () => {
      prisma.offer.count.mockResolvedValue(45);
      const result = await service.listSales(artistId, {
        page: 3,
        pageSize: 20,
      });
      expect(result).toMatchObject({ total: 45, page: 3, pageSize: 20 });
      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 40,
          take: 20,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
    });

    it('search: the seller can find the buyer, the buyer side cannot', async () => {
      const buyerFilter = { buyer: { email: expect.anything() as unknown } };
      const searched = () =>
        (
          prisma.offer.findMany.mock.lastCall as [{ where: { OR: unknown[] } }]
        )[0].where.OR;

      await service.listSales(artistId, { ...firstPage, search: 'ada' });
      expect(searched()).toContainEqual(buyerFilter);

      await service.listMine(buyerId, { ...firstPage, search: 'ada' });
      expect(searched()).not.toContainEqual(buyerFilter);
      expect(searched()).toContainEqual({
        artwork: { title: { contains: 'ada', mode: 'insensitive' } },
      });
    });

    it('filters are ANDed next to the base condition', async () => {
      await service.listOrganization(orgId, {
        ...firstPage,
        stage: 'toShip',
        payout: 'paid',
      });
      const where = (
        prisma.offer.findMany.mock.lastCall as [{ where: { AND: unknown[] } }]
      )[0].where;
      expect(where).toHaveProperty('transaction');
      expect(where.AND).toHaveLength(2);
    });

    it('seller view carries the artist share and where to pay it', async () => {
      prisma.offer.findMany.mockResolvedValue([order()]);
      const [view] = (await service.listSales(artistId, firstPage)).items;
      expect(view).toMatchObject({
        paymentMethod: 'CARD',
        artistShare: 1_275_000n,
        artistPayoutAccount: { iban: 'TR330006100519786457841326' },
        payout: null,
      });
    });
  });

  describe('getOne', () => {
    it.each([
      ['the artist', artist],
      ["an admin of the artist's gallery", admin],
    ])('%s gets the seller view (who/where to ship)', async (_, who) => {
      const view = await service.getOne('order-1', who);
      expect(view).toMatchObject({
        id: 'order-1',
        buyer: { email: 'buyer@example.com' },
      });
    });

    it('only the gallery admin sees the revenue split (Agora / Green Pi), never the artist', async () => {
      const split = calculateRevenueSplit(
        1_500_000n,
        'TRY',
        'CARD',
        DEFAULT_REVENUE_RATES,
      );
      prisma.offer.findUnique.mockResolvedValue(
        order({
          buyerFeeAmount: split.buyerFee,
          revenueSplit: JSON.parse(
            JSON.stringify(toRevenueSnapshot(split, DEFAULT_REVENUE_RATES)),
          ),
        }),
      );
      const forAdmin = await service.getOne('order-1', admin);
      expect(forAdmin).toMatchObject({
        totalCharged: split.total,
        buyerFeeAmount: split.buyerFee,
        revenue: { split: { agoraShare: split.agoraShare } },
      });
      const forArtist = await service.getOne('order-1', artist);
      expect(forArtist).not.toHaveProperty('revenue');
      expect(forArtist).toMatchObject({ totalCharged: split.total });
    });

    it('the buyer gets the buyer view, without seller-only fields', async () => {
      const view = await service.getOne(
        'order-1',
        actor(buyerId, UserRole.VISITOR),
      );
      expect(view.id).toBe('order-1');
      expect(view).not.toHaveProperty('buyer');
      expect(view).not.toHaveProperty('commissionAmount');
    });

    it('never shows a bid (no payment) as an order — the artist must not see its buyer', async () => {
      prisma.offer.findUnique.mockResolvedValue(
        order({ kind: 'OFFER', status: 'PENDING', transaction: null }),
      );
      await expect(service.getOne('order-1', artist)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.getOne('order-1', actor(buyerId, UserRole.VISITOR)),
      ).rejects.toThrow(NotFoundException);
    });

    it.each([
      ["another gallery's admin", otherAdmin],
      ['an unrelated user', stranger],
    ])('404s for %s', async (_, who) => {
      await expect(service.getOne('order-1', who)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('ship', () => {
    const dto = { carrier: 'YURTICI', trackingNumber: ' ABC123 ' };

    it.each([
      ['the artist', artist],
      ["an admin of the artist's gallery", admin],
    ])(
      '%s ships a paid order: SHIPPED + shipment, buyer told',
      async (_, who) => {
        await service.ship('order-1', who, dto);

        expect(prisma.offer.updateMany).toHaveBeenCalledWith({
          where: { id: 'order-1', status: 'PAYMENT_HELD' },
          data: { status: 'SHIPPED' },
        });
        expect(prisma.shipment.create).toHaveBeenCalledWith({
          data: {
            offerId: 'order-1',
            carrier: 'YURTICI',
            trackingNumber: 'ABC123',
            shippedById: who.sub,
          },
        });
        expect(notifications.createForMany).toHaveBeenCalledWith(
          expect.arrayContaining([buyerId]),
          'ORDER_SHIPPED',
          expect.objectContaining({
            carrier: 'Yurtiçi Kargo',
            trackingNumber: 'ABC123',
          }),
        );
        expect(mail.sendOrderShipped).toHaveBeenCalledWith(
          'buyer@example.com',
          expect.objectContaining({
            trackingNumber: 'ABC123',
            trackingUrl: expect.stringContaining('ABC123') as string,
            link: 'https://www.example.com/dashboard',
          }),
        );
      },
    );

    it("the artist ships → the buyer and the gallery's admins are told", async () => {
      await service.ship('order-1', artist, dto);
      const [recipients, type] = notifications.createForMany.mock.calls[0] as [
        string[],
        string,
      ];
      expect(type).toBe('ORDER_SHIPPED');
      expect([...recipients].sort()).toEqual([buyerId, 'user-admin'].sort());
    });

    it('an admin ships for the artist → the buyer and the artist are told, not that admin', async () => {
      await service.ship('order-1', admin, dto);
      const [recipients] = notifications.createForMany.mock.calls[0] as [
        string[],
      ];
      expect([...recipients].sort()).toEqual([buyerId, artistId].sort());
    });

    it.each([
      ["another gallery's admin", otherAdmin],
      ['an unrelated user', stranger],
    ])('404s for %s', async (_, who) => {
      await expect(service.ship('order-1', who, dto)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.offer.updateMany).not.toHaveBeenCalled();
    });

    it('corrects the tracking info of a shipped order without moving it', async () => {
      prisma.offer.findUnique.mockResolvedValue(shipped());
      await service.ship('order-1', artist, {
        carrier: 'ARAS',
        trackingNumber: 'XYZ9',
      });
      expect(prisma.offer.updateMany).not.toHaveBeenCalled();
      expect(prisma.shipment.update).toHaveBeenCalledWith({
        where: { offerId: 'order-1' },
        data: {
          carrier: 'ARAS',
          trackingNumber: 'XYZ9',
          shippedById: artistId,
        },
      });
    });

    it.each(['RELEASED', 'CANCELLED'])('refuses a %s order', async (status) => {
      prisma.offer.findUnique.mockResolvedValue(order({ status }));
      await expect(service.ship('order-1', artist, dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('a concurrent change (refunded meanwhile) → conflict, no shipment', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.ship('order-1', artist, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shipment.create).not.toHaveBeenCalled();
      expect(mail.sendOrderShipped).not.toHaveBeenCalled();
    });
  });

  describe('confirmDelivery', () => {
    beforeEach(() => prisma.offer.findUnique.mockResolvedValue(shipped()));

    it('completes the order: DELIVERED → RELEASED, artwork SOLD, seller side told', async () => {
      await service.confirmDelivery('order-1', buyerId);

      expect(prisma.offer.updateMany).toHaveBeenCalledWith({
        where: { id: 'order-1', status: 'SHIPPED' },
        data: { status: 'DELIVERED' },
      });
      expect(prisma.shipment.update).toHaveBeenCalledWith({
        where: { offerId: 'order-1' },
        data: {
          deliveredAt: expect.any(Date) as Date,
          deliveryConfirmation: 'BUYER',
        },
      });
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { offerId: 'order-1' },
        data: { status: 'RELEASED', releasedAt: expect.any(Date) as Date },
      });
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'order-1' },
        data: { status: 'RELEASED' },
      });
      expect(prisma.artwork.update).toHaveBeenCalledWith({
        where: { id: 'artwork-1' },
        data: { status: 'SOLD' },
      });
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [artistId, 'user-admin'],
        'ORDER_DELIVERED',
        expect.objectContaining({ offerId: 'order-1', auto: false }),
      );
    });

    it('only the buyer can confirm', async () => {
      await expect(
        service.confirmDelivery('order-1', artistId),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.offer.updateMany).not.toHaveBeenCalled();
    });

    it('a second confirm (or one before shipping) is refused and changes nothing', async () => {
      prisma.offer.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.confirmDelivery('order-1', buyerId)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.artwork.update).not.toHaveBeenCalled();
      expect(notifications.createForMany).not.toHaveBeenCalled();
    });
  });

  describe('autoConfirmDue', () => {
    it(`completes orders shipped more than ${DELIVERY_AUTO_CONFIRM_DAYS} days ago as AUTO`, async () => {
      const now = new Date('2026-12-20T10:00:00Z');
      prisma.offer.findMany.mockResolvedValue([{ id: 'order-1' }]);
      prisma.offer.findUnique.mockResolvedValue(shipped());

      await expect(service.autoConfirmDue(now)).resolves.toBe(1);

      expect(prisma.offer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'SHIPPED',
            shipment: {
              shippedAt: {
                lt: new Date(
                  now.getTime() - DELIVERY_AUTO_CONFIRM_DAYS * 86_400_000,
                ),
              },
            },
          },
        }),
      );
      expect(prisma.shipment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            deliveryConfirmation: 'AUTO',
          }) as object,
        }),
      );
      expect(notifications.createForMany).toHaveBeenCalledWith(
        expect.any(Array),
        'ORDER_DELIVERED',
        expect.objectContaining({ auto: true }),
      );
    });

    it('one failing order does not stop the rest', async () => {
      prisma.offer.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
      prisma.offer.findUnique.mockResolvedValue(shipped());
      prisma.$transaction
        .mockRejectedValueOnce(new Error('db hiccup'))
        .mockImplementationOnce((fn: (tx: unknown) => unknown) => fn(prisma));
      await expect(service.autoConfirmDue()).resolves.toBe(1);
    });
  });

  describe('refund', () => {
    it('gives back everything the buyer paid, the card fee share included', async () => {
      prisma.offer.findUnique.mockResolvedValue(
        order({ buyerFeeAmount: 33_000n }),
      );
      await service.refund('order-1', admin);
      expect(payments.refundPayment).toHaveBeenCalledWith(
        'pay-1',
        1_533_000n,
        'TRY',
        expect.any(String),
      );
    });

    it('gallery admin: refunds in full under the row lock, cancels, tells the buyer', async () => {
      await service.refund('order-1', admin);

      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(payments.refundPayment).toHaveBeenCalledWith(
        'pay-1',
        1_500_000n,
        'TRY',
        expect.any(String),
      );
      expect(prisma.offer.update).toHaveBeenCalledWith({
        where: { id: 'order-1' },
        data: { status: 'CANCELLED', respondedAt: expect.any(Date) as Date },
      });
      expect(prisma.transaction.update).toHaveBeenCalledWith({
        where: { offerId: 'order-1' },
        data: expect.objectContaining({ status: 'REFUNDED' }) as object,
      });
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [buyerId],
        'ORDER_REFUNDED',
        expect.objectContaining({ offerId: 'order-1' }),
      );
      expect(mail.sendOrderRefunded).toHaveBeenCalledWith(
        'buyer@example.com',
        expect.objectContaining({ artworkTitle: 'Test Artwork' }),
      );
    });

    it.each([
      ['the artist', artist],
      ["another gallery's admin", otherAdmin],
    ])('404s for %s', async (_, who) => {
      await expect(service.refund('order-1', who)).rejects.toThrow(
        NotFoundException,
      );
      expect(payments.refundPayment).not.toHaveBeenCalled();
    });

    it('refuses once shipped (checked under the lock) — no money moves', async () => {
      prisma.offer.findUniqueOrThrow.mockResolvedValue({ status: 'SHIPPED' });
      await expect(service.refund('order-1', admin)).rejects.toThrow(
        ConflictException,
      );
      expect(payments.refundPayment).not.toHaveBeenCalled();
      expect(prisma.offer.update).not.toHaveBeenCalled();
    });

    it('a provider failure changes nothing', async () => {
      payments.refundPayment.mockRejectedValue(new Error('10223'));
      await expect(service.refund('order-1', admin)).rejects.toThrow(
        BadGatewayException,
      );
      expect(prisma.offer.update).not.toHaveBeenCalled();
      expect(mail.sendOrderRefunded).not.toHaveBeenCalled();
    });

    it('refuses an order without a provider payment', async () => {
      prisma.offer.findUnique.mockResolvedValue(
        order({
          transaction: {
            status: 'HELD',
            provider: 'stub',
            providerRef: 'stub_1',
          },
        }),
      );
      await expect(service.refund('order-1', admin)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('bank transfer orders', () => {
    const pendingTransfer = () =>
      order({
        status: 'ACCEPTED',
        paymentDeadline: new Date('2026-12-22T12:00:00Z'),
        transaction: {
          status: 'PENDING',
          provider: 'bank_transfer',
          providerRef: null,
          heldAt: null,
          paymentReference: 'VEA-ABC234',
        },
      });

    it('the buyer sees where to send it, with the code and the deadline', async () => {
      prisma.offer.findUnique.mockResolvedValue(pendingTransfer());
      bankAccounts.findFor.mockResolvedValue({
        bankName: 'Örnek Bank',
        accountHolder: 'Galeri A.Ş.',
        iban: 'TR330006100519786457841326',
      });
      const view = await service.getOne(
        'order-1',
        actor(buyerId, UserRole.VISITOR),
      );
      expect(view).toMatchObject({
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'VEA-ABC234',
        paymentDeadline: new Date('2026-12-22T12:00:00Z'),
        bankTransfer: { iban: 'TR330006100519786457841326' },
      });
      expect(bankAccounts.findFor).toHaveBeenCalledWith(orgId, 'TRY');
    });

    it('the gallery admin sees it to confirm; the artist does not until it is paid', async () => {
      prisma.offer.findUnique.mockResolvedValue(pendingTransfer());
      await expect(service.getOne('order-1', admin)).resolves.toMatchObject({
        buyer: { email: 'buyer@example.com' },
      });
      await expect(service.getOne('order-1', artist)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('refunding a paid transfer records the bank refund, no iyzico call', async () => {
      prisma.offer.findUnique.mockResolvedValue(
        order({
          transaction: {
            status: 'HELD',
            provider: 'bank_transfer',
            providerRef: 'VEA-ABC234',
            heldAt: new Date(),
            paymentReference: 'VEA-ABC234',
          },
        }),
      );
      await service.refund('order-1', admin);
      expect(payments.refundPayment).not.toHaveBeenCalled();
      expect(prisma.transaction.update).toHaveBeenCalledWith({
        where: { offerId: 'order-1' },
        data: expect.objectContaining({
          status: 'REFUNDED',
          failureReason: expect.stringContaining('by hand') as string,
        }) as object,
      });
    });
  });

  describe('payArtist', () => {
    beforeEach(() =>
      prisma.offer.findUnique.mockResolvedValue(order({ status: 'RELEASED' })),
    );

    it('records amount − commission to the artist IBAN, tells the artist', async () => {
      await service.payArtist('order-1', admin, ' Dekont 123 ');
      expect(prisma.artistPayout.create).toHaveBeenCalledWith({
        data: {
          offerId: 'order-1',
          amount: 1_275_000n,
          currency: 'TRY',
          iban: 'TR330006100519786457841326',
          accountHolder: 'Ressam Kişi',
          note: 'Dekont 123',
          paidById: 'user-admin',
        },
      });
      expect(notifications.createForMany).toHaveBeenCalledWith(
        [artistId],
        'ARTIST_PAID',
        expect.objectContaining({ amount: 1_275_000 }),
      );
      expect(mail.sendArtistPaid).toHaveBeenCalledWith(
        'artist@example.com',
        expect.objectContaining({ artworkTitle: 'Test Artwork' }),
      );
    });

    it.each(['PAYMENT_HELD', 'SHIPPED'])(
      'waits until the order is completed (%s)',
      async (status) => {
        prisma.offer.findUnique.mockResolvedValue(order({ status }));
        await expect(service.payArtist('order-1', admin)).rejects.toThrow(
          ConflictException,
        );
        expect(prisma.artistPayout.create).not.toHaveBeenCalled();
      },
    );

    it('only once', async () => {
      prisma.offer.findUnique.mockResolvedValue(
        order({ status: 'RELEASED', payout: { id: 'p1' } }),
      );
      await expect(service.payArtist('order-1', admin)).rejects.toThrow(
        ConflictException,
      );
    });

    it('two admins at once: the second is refused by the unique order', async () => {
      prisma.artistPayout.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.payArtist('order-1', admin)).rejects.toThrow(
        ConflictException,
      );
    });

    it.each([
      ['the artist', artist],
      ["another gallery's admin", otherAdmin],
    ])('404s for %s', async (_, who) => {
      await expect(service.payArtist('order-1', who)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
