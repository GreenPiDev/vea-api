import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  UserRole,
  type DeliveryConfirmation,
  Prisma,
  type TransactionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentService, PAYMENT_PROVIDER } from '../payments/payment.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '../notifications/notification-types';
import { OrganizationsService } from '../organizations/organizations.service';
import { MailService } from '../mail/mail.service';
import { toSafeNumber } from '../common/bigint-json';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { findCarrier, trackingUrl } from './carriers';
import { formatMoney, shipByDeadline } from './order-format';
import { BANK_TRANSFER_PROVIDER } from '../payments/providers';
import { chargedAmount } from '../revenue/charged-amount';
import { fromRevenueSnapshot } from '../revenue/revenue-split';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import type { ShipOrderDto } from './dto/ship-order.dto';
import type { OrdersQueryDto, SalesQueryDto } from './dto/orders-query.dto';
import { orderFilters } from './order-filters';
import {
  containsSearch,
  paginate,
  type ContainsFilter,
} from '../common/pagination/paginate';

/** The artist's share: price − platform commission (whole price on rows without a snapshot). */
function artistShare(order: {
  amount: bigint;
  commissionAmount: bigint | null;
}): bigint {
  return order.amount - (order.commissionAmount ?? 0n);
}

// A purchase that took the buyer's money (refunded ones included) is their order.
const BUYER_ORDER_TX_STATUSES: TransactionStatus[] = [
  'HELD',
  'RELEASED',
  'REFUNDED',
];

/** A shipped order the buyer hasn't confirmed is completed this long after shipping. */
export const DELIVERY_AUTO_CONFIRM_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;

// What every order view needs, in one query.
const ORDER_INCLUDE = {
  artwork: {
    select: {
      id: true,
      title: true,
      imageUrl: true,
      artistDisplayName: true,
      artistProfile: {
        select: {
          userId: true,
          displayName: true,
          payoutAccountHolder: true,
          payoutIban: true,
          user: { select: { organizationId: true, email: true } },
        },
      },
    },
  },
  buyer: { select: { id: true, email: true, name: true } },
  shipment: true,
  payout: true,
  transaction: {
    select: {
      status: true,
      provider: true,
      providerRef: true,
      heldAt: true,
      paymentReference: true,
    },
  },
} satisfies Prisma.OfferInclude;

/** A bank transfer the buyer chose but the gallery hasn't confirmed yet. */
const PENDING_TRANSFER: Prisma.TransactionWhereInput = {
  provider: BANK_TRANSFER_PROVIDER,
  status: 'PENDING',
};

function isPendingTransfer(order: OrderRow): boolean {
  return (
    order.transaction?.provider === BANK_TRANSFER_PROVIDER &&
    order.transaction.status === 'PENDING'
  );
}

type OrderRow = Prisma.OfferGetPayload<{ include: typeof ORDER_INCLUDE }>;

/** What the order tables show, so it can be searched for. */
function searchFields(c: ContainsFilter): Prisma.OfferWhereInput[] {
  return [
    { artwork: { title: c } },
    { artwork: { artistDisplayName: c } },
    { artwork: { artistProfile: { displayName: c } } },
    { shipment: { trackingNumber: c } },
    { transaction: { paymentReference: c } },
  ];
}

/** Seller tables also show the buyer: account, delivery contact and city. */
function sellerSearchFields(c: ContainsFilter): Prisma.OfferWhereInput[] {
  const address = (field: string): Prisma.OfferWhereInput => ({
    shippingAddress: {
      path: [field],
      string_contains: c.contains,
      mode: c.mode,
    },
  });
  return [
    ...searchFields(c),
    { buyer: { email: c } },
    { buyer: { name: c } },
    address('contactName'),
    address('city'),
  ];
}

/**
 * Orders = paid offers (in practice "Hemen Al" purchases): the buyer's
 * "Siparişlerim", the artist's "Satışlarım", the gallery's "Satışlar", and the
 * shipping/delivery steps after payment —
 * PAYMENT_HELD (paid, to ship) → SHIPPED (carrier + tracking number) →
 * DELIVERED → RELEASED (completed; the artwork becomes SOLD). The buyer
 * confirms delivery, or the sweep does DELIVERY_AUTO_CONFIRM_DAYS after
 * shipping. Before shipping, a gallery admin can cancel and refund.
 *
 * Every state change is a status-guarded update (`updateMany where status`),
 * so a double click, two admins, or the sweep racing a buyer can't apply a
 * step twice.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly notifications: NotificationsService,
    private readonly organizations: OrganizationsService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly bankAccounts: BankAccountsService,
  ) {}

  /** The buyer's orders — every purchase that took money, refunded ones included. */
  async listMine(buyerId: string, query: OrdersQueryDto) {
    return this.pageOrders(
      {
        buyerId,
        // Money taken (refunded included), or a transfer still to be sent.
        transaction: {
          OR: [{ status: { in: BUYER_ORDER_TX_STATUSES } }, PENDING_TRANSFER],
        },
        ...containsSearch(query.search, searchFields),
        AND: orderFilters(query),
      },
      query,
      'buyer',
    );
  }

  /** The artist's sales — with what they need to ship (buyer contact, address). */
  async listSales(userId: string, query: SalesQueryDto) {
    return this.listForSeller(
      { artwork: { artistProfile: { userId } } },
      query,
    );
  }

  /** Every sale of the gallery's artists, and the transfers it should watch for. */
  async listOrganization(organizationId: string, query: SalesQueryDto) {
    return this.listForSeller(
      { artwork: { artistProfile: { user: { organizationId } } } },
      query,
      { includePendingTransfers: true },
    );
  }

  async ship(orderId: string, actor: JwtPayload, dto: ShipOrderDto) {
    const order = await this.getForSeller(orderId, actor);
    const trackingNumber = dto.trackingNumber.trim();

    if (order.status === 'PAYMENT_HELD') {
      await this.prisma.$transaction(async (tx) => {
        const moved = await tx.offer.updateMany({
          where: { id: orderId, status: 'PAYMENT_HELD' },
          data: { status: 'SHIPPED' },
        });
        if (moved.count === 0) {
          throw new ConflictException('This order has changed, reload it');
        }
        await tx.shipment.create({
          data: {
            offerId: orderId,
            carrier: dto.carrier,
            trackingNumber,
            shippedById: actor.sub,
          },
        });
      });
    } else if (order.status === 'SHIPPED') {
      // A correction (typo, other carrier) — allowed until delivery.
      await this.prisma.shipment.update({
        where: { offerId: orderId },
        data: { carrier: dto.carrier, trackingNumber, shippedById: actor.sub },
      });
    } else {
      throw new ConflictException('This order cannot be shipped');
    }

    const carrierName = findCarrier(dto.carrier)?.name ?? dto.carrier;
    // The buyer, the artist and the gallery's admins, so everyone follows
    // shipping — except whoever just entered it (the artist, or an admin
    // shipping on the artist's behalf).
    const galleryAdmins = await this.organizations.getOrgAdminUserIds(
      order.artwork.artistProfile.user.organizationId,
    );
    const recipients = new Set([
      order.buyerId,
      order.artwork.artistProfile.userId,
      ...galleryAdmins,
    ]);
    recipients.delete(actor.sub);
    await this.notifications.createForMany(
      [...recipients],
      NOTIFICATION_TYPES.OrderShipped,
      {
        offerId: order.id,
        artworkId: order.artwork.id,
        artworkTitle: order.artwork.title,
        carrier: carrierName,
        trackingNumber,
      },
    );
    await this.mail.sendOrderShipped(order.buyer.email, {
      artworkTitle: order.artwork.title,
      amount: formatMoney(order.amount, order.currency),
      link: this.dashboardLink(),
      carrierName,
      trackingNumber,
      trackingUrl: trackingUrl(dto.carrier, trackingNumber),
    });
    return this.toView(await this.getOrder(orderId), 'seller');
  }

  /**
   * One order for its detail page: the seller view for the artist or an admin
   * of the artist's gallery, the buyer view for the buyer; 404 for anyone
   * else — and for an offer that never became an order, so this can't be
   * used to read a bid's buyer (bids keep the buyer hidden from the artist).
   */
  async getOne(orderId: string, actor: JwtPayload) {
    const order = await this.getOrder(orderId);
    const pendingTransfer = isPendingTransfer(order);
    // A transfer still to arrive is the gallery admin's to watch, not the
    // artist's: the buyer stays hidden from the artist until it's paid.
    const sellerMaySee =
      !!order.transaction?.heldAt ||
      (pendingTransfer && actor.role === UserRole.GALLERY_ADMIN);
    if (this.isSellerSide(order, actor) && sellerMaySee) {
      const view = this.toView(order, 'seller');
      // Agora / Green Pi's shares are the gallery's business, not the artist's.
      if (actor.role !== UserRole.GALLERY_ADMIN) return view;
      const stored = fromRevenueSnapshot(order.revenueSplit);
      return {
        ...view,
        // The gallery writes the invoice; the artist has no use for tax details.
        invoiceInfo: order.invoiceInfo,
        revenue: stored && { ...stored },
      };
    }
    if (
      order.buyerId === actor.sub &&
      order.transaction &&
      (BUYER_ORDER_TX_STATUSES.includes(order.transaction.status) ||
        pendingTransfer)
    ) {
      const view = this.toView(order, 'buyer');
      // Where to send it — only while it's still to be sent.
      const account = pendingTransfer
        ? await this.bankAccounts.findFor(
            order.artwork.artistProfile.user.organizationId,
            order.currency,
          )
        : null;
      return {
        ...view,
        invoiceInfo: order.invoiceInfo,
        bankTransfer: account && {
          bankName: account.bankName,
          accountHolder: account.accountHolder,
          iban: account.iban,
        },
      };
    }
    throw new NotFoundException('Order not found');
  }

  /** The buyer pressed "Teslim aldım". */
  async confirmDelivery(orderId: string, buyerId: string) {
    const order = await this.getOrder(orderId);
    if (order.buyerId !== buyerId)
      throw new NotFoundException('Order not found');
    if (!(await this.complete(orderId, 'BUYER'))) {
      throw new ConflictException('This order is not waiting for delivery');
    }
    return this.toView(await this.getOrder(orderId), 'buyer');
  }

  /** Sweep: shipped orders nobody confirmed within DELIVERY_AUTO_CONFIRM_DAYS. */
  async autoConfirmDue(now = new Date()): Promise<number> {
    const due = await this.prisma.offer.findMany({
      where: {
        status: 'SHIPPED',
        shipment: {
          shippedAt: {
            lt: new Date(now.getTime() - DELIVERY_AUTO_CONFIRM_DAYS * DAY_MS),
          },
        },
      },
      select: { id: true },
      take: 100,
    });
    let completed = 0;
    for (const { id } of due) {
      try {
        if (await this.complete(id, 'AUTO')) completed += 1;
      } catch (error) {
        this.logger.error(
          `Auto delivery failed for order ${id}: ${(error as Error).message}`,
        );
      }
    }
    return completed;
  }

  /**
   * Gallery admin cancels a paid, not yet shipped order and refunds it in
   * full. The order row stays locked during the provider call, so the artist
   * can't ship it meanwhile (their guarded update waits, then finds it
   * cancelled).
   */
  async refund(orderId: string, actor: JwtPayload) {
    const order = await this.getOrder(orderId);
    if (
      actor.role !== UserRole.GALLERY_ADMIN ||
      !actor.organizationId ||
      actor.organizationId !== order.artwork.artistProfile.user.organizationId
    ) {
      throw new NotFoundException('Order not found');
    }
    const provider = order.transaction?.provider;
    const paymentId = order.transaction?.providerRef;
    // Card: iyzico gives the money back. Bank transfer: the gallery sends it
    // back from its bank by hand — this only records that it did.
    const byCard = provider === PAYMENT_PROVIDER && !!paymentId;
    if (!byCard && provider !== BANK_TRANSFER_PROVIDER) {
      throw new ConflictException('This order has no refundable payment');
    }

    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Offer" WHERE id = ${orderId} FOR UPDATE`;
        const current = await tx.offer.findUniqueOrThrow({
          where: { id: orderId },
        });
        if (current.status !== 'PAYMENT_HELD') {
          throw new ConflictException(
            'Only an order not yet shipped can be refunded',
          );
        }
        try {
          if (byCard && paymentId) {
            await this.payments.refundPayment(
              paymentId,
              chargedAmount(order),
              order.currency,
              '127.0.0.1',
            );
          }
        } catch (error) {
          this.logger.error(
            `Refund failed for order ${orderId}: ${(error as Error).message}`,
          );
          throw new BadGatewayException('The refund could not be made');
        }
        await tx.offer.update({
          where: { id: orderId },
          data: { status: 'CANCELLED', respondedAt: new Date() },
        });
        await tx.transaction.update({
          where: { offerId: orderId },
          data: {
            status: 'REFUNDED',
            failureReason: byCard
              ? `refunded by gallery (${actor.sub})`
              : `refunded by bank transfer, by hand (${actor.sub})`,
          },
        });
      },
      // The provider call runs inside: give it its timeout plus margin.
      { timeout: 30_000 },
    );

    const amount = formatMoney(order.amount, order.currency);
    await this.notifications.createForMany(
      [order.buyerId],
      NOTIFICATION_TYPES.OrderRefunded,
      {
        offerId: order.id,
        artworkId: order.artwork.id,
        artworkTitle: order.artwork.title,
        amount: toSafeNumber(order.amount),
        currency: order.currency,
      },
    );
    await this.mail.sendOrderRefunded(order.buyer.email, {
      artworkTitle: order.artwork.title,
      amount,
      link: this.dashboardLink(),
    });
    return this.toView(await this.getOrder(orderId), 'seller');
  }

  /**
   * The gallery sent the artist their share of a completed sale (amount −
   * commission): record it, with the IBAN it went to. Once per order.
   */
  async payArtist(orderId: string, actor: JwtPayload, note?: string) {
    const order = await this.getOrder(orderId);
    if (
      actor.role !== UserRole.GALLERY_ADMIN ||
      !actor.organizationId ||
      actor.organizationId !== order.artwork.artistProfile.user.organizationId
    ) {
      throw new NotFoundException('Order not found');
    }
    if (order.status !== 'RELEASED') {
      throw new ConflictException(
        'The artist is paid once the order is completed (delivered)',
      );
    }
    if (order.payout) {
      throw new ConflictException('This sale has already been paid out');
    }
    const amount = artistShare(order);
    try {
      await this.prisma.artistPayout.create({
        data: {
          offerId: orderId,
          amount,
          currency: order.currency,
          iban: order.artwork.artistProfile.payoutIban,
          accountHolder: order.artwork.artistProfile.payoutAccountHolder,
          note: note?.trim() || null,
          paidById: actor.sub,
        },
      });
    } catch (error) {
      // Two admins at once: the unique offerId lets one through.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('This sale has already been paid out');
      }
      throw error;
    }

    const artistId = order.artwork.artistProfile.userId;
    await this.notifications.createForMany(
      [artistId],
      NOTIFICATION_TYPES.ArtistPaid,
      {
        offerId: order.id,
        artworkId: order.artwork.id,
        artworkTitle: order.artwork.title,
        amount: toSafeNumber(amount),
        currency: order.currency,
      },
    );
    await this.mail.sendArtistPaid(order.artwork.artistProfile.user.email, {
      artworkTitle: order.artwork.title,
      amount: formatMoney(amount, order.currency),
      link: this.dashboardLink(),
    });
    return this.toView(await this.getOrder(orderId), 'seller');
  }

  /** SHIPPED → DELIVERED → RELEASED, artwork SOLD. False if it wasn't SHIPPED. */
  private async complete(
    orderId: string,
    via: DeliveryConfirmation,
  ): Promise<boolean> {
    const done = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.offer.updateMany({
        where: { id: orderId, status: 'SHIPPED' },
        data: { status: 'DELIVERED' },
      });
      if (moved.count === 0) return null;
      const now = new Date();
      await tx.shipment.update({
        where: { offerId: orderId },
        data: { deliveredAt: now, deliveryConfirmation: via },
      });
      await tx.transaction.updateMany({
        where: { offerId: orderId },
        data: { status: 'RELEASED', releasedAt: now },
      });
      const offer = await tx.offer.update({
        where: { id: orderId },
        data: { status: 'RELEASED' },
      });
      await tx.artwork.update({
        where: { id: offer.artworkId },
        data: { status: 'SOLD' },
      });
      return offer;
    });
    if (!done) return false;

    const order = await this.getOrder(orderId);
    await this.notifications.createForMany(
      [
        order.artwork.artistProfile.userId,
        ...(await this.organizations.getOrgAdminUserIds(
          order.artwork.artistProfile.user.organizationId,
        )),
      ],
      NOTIFICATION_TYPES.OrderDelivered,
      {
        offerId: order.id,
        artworkId: order.artwork.id,
        artworkTitle: order.artwork.title,
        auto: via === 'AUTO',
      },
    );
    return true;
  }

  private async listForSeller(
    where: Prisma.OfferWhereInput,
    query: SalesQueryDto,
    { includePendingTransfers = false } = {},
  ) {
    // heldAt: the payment was confirmed at some point — excludes a late
    // payment that was refunded automatically (never a sale to ship).
    const paid: Prisma.TransactionWhereInput = { heldAt: { not: null } };
    return this.pageOrders(
      {
        ...where,
        transaction: includePendingTransfers
          ? { OR: [paid, PENDING_TRANSFER] }
          : paid,
        ...containsSearch(query.search, sellerSearchFields),
        AND: orderFilters(query),
      },
      query,
      'seller',
    );
  }

  /** One page of an order list, newest first. */
  private async pageOrders(
    where: Prisma.OfferWhereInput,
    query: OrdersQueryDto,
    side: 'buyer' | 'seller',
  ) {
    const page = await paginate(query, (args) =>
      this.prisma.$transaction([
        this.prisma.offer.findMany({
          where,
          include: ORDER_INCLUDE,
          // id: a stable order between pages when two share a timestamp.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...args,
        }),
        this.prisma.offer.count({ where }),
      ]),
    );
    return { ...page, items: page.items.map((row) => this.toView(row, side)) };
  }

  private async getOrder(orderId: string): Promise<OrderRow> {
    const order = await this.prisma.offer.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /** The artist of the work, or an admin of the artist's gallery — same 404 for anyone else. */
  private async getForSeller(orderId: string, actor: JwtPayload) {
    const order = await this.getOrder(orderId);
    if (!this.isSellerSide(order, actor)) {
      throw new NotFoundException('Order not found');
    }
    return order;
  }

  private isSellerSide(order: OrderRow, actor: JwtPayload): boolean {
    const artist = order.artwork.artistProfile;
    if (artist.userId === actor.sub) return true;
    return (
      actor.role === UserRole.GALLERY_ADMIN &&
      !!actor.organizationId &&
      actor.organizationId === artist.user.organizationId
    );
  }

  private toView(order: OrderRow, side: 'buyer' | 'seller') {
    const shipment = order.shipment;
    const transfer = order.transaction?.provider === BANK_TRANSFER_PROVIDER;
    const view = {
      id: order.id,
      kind: order.kind,
      status: order.status,
      paymentMethod: transfer ? ('BANK_TRANSFER' as const) : ('CARD' as const),
      // Bank transfer: the code in the transfer's description, and until
      // when it's held for the buyer (while still awaited).
      paymentReference: transfer ? order.transaction?.paymentReference : null,
      paymentDeadline:
        order.status === 'ACCEPTED' ? order.paymentDeadline : null,
      amount: order.amount,
      // Card: the buyer's share of the card fee, on top of the price.
      buyerFeeAmount: order.buyerFeeAmount ?? 0n,
      totalCharged: chargedAmount(order),
      currency: order.currency,
      createdAt: order.createdAt,
      refunded: order.transaction?.status === 'REFUNDED',
      shippingAddress: order.shippingAddress,
      // Business days promised at purchase, and the deadline they give from
      // the confirmed payment (the sales tables count down to it).
      shippingDays: order.shippingDays,
      shipBy: shipByDeadline(order.transaction?.heldAt, order.shippingDays),
      artwork: {
        id: order.artwork.id,
        title: order.artwork.title,
        imageUrl: order.artwork.imageUrl,
        artistName:
          order.artwork.artistDisplayName ||
          order.artwork.artistProfile.displayName,
      },
      shipment: shipment && {
        carrier: shipment.carrier,
        carrierName: findCarrier(shipment.carrier)?.name ?? shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        trackingUrl: trackingUrl(shipment.carrier, shipment.trackingNumber),
        shippedAt: shipment.shippedAt,
        deliveredAt: shipment.deliveredAt,
        deliveryConfirmation: shipment.deliveryConfirmation,
      },
      // When the sweep will complete a shipped order the buyer hasn't confirmed.
      autoDeliveryAt:
        order.status === 'SHIPPED' && shipment
          ? new Date(
              shipment.shippedAt.getTime() +
                DELIVERY_AUTO_CONFIRM_DAYS * DAY_MS,
            )
          : null,
    };
    if (side === 'buyer') return view;
    // Paid orders only reach this side: the artist/gallery needs to know
    // who to ship to (the bid-stage rule of hiding the buyer doesn't apply).
    return {
      ...view,
      buyer: { email: order.buyer.email, name: order.buyer.name },
      commissionAmount: order.commissionAmount,
      artistShare: artistShare(order),
      // Where the gallery sends the artist's share (the artist's own entry).
      artistPayoutAccount: {
        accountHolder: order.artwork.artistProfile.payoutAccountHolder,
        iban: order.artwork.artistProfile.payoutIban,
      },
      payout: order.payout && {
        amount: order.payout.amount,
        currency: order.payout.currency,
        iban: order.payout.iban,
        accountHolder: order.payout.accountHolder,
        note: order.payout.note,
        paidAt: order.payout.paidAt,
      },
    };
  }

  private dashboardLink(): string {
    const base = (
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
    return `${base}/dashboard`;
  }
}
