import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TransactionStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { containsSearch, paginate } from '../common/pagination/paginate';
import {
  AccountStatusFilter,
  CustomerActivityFilter,
  CustomersQueryDto,
  UsersQueryDto,
} from './dto/users-query.dto';

// Money actually changed hands (and stayed): a paid order, held or released.
const PAID: TransactionStatus[] = ['HELD', 'RELEASED'];

const PAID_OFFER: Prisma.OfferWhereInput = {
  transaction: { is: { status: { in: PAID } } },
};
const REFUNDED_OFFER: Prisma.OfferWhereInput = {
  transaction: { is: { status: 'REFUNDED' } },
};

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  phone: true,
  role: true,
  createdAt: true,
  deactivatedAt: true,
  offers: {
    orderBy: { createdAt: 'desc' },
    select: {
      kind: true,
      createdAt: true,
      shippingAddress: true,
      transaction: { select: { status: true } },
    },
  },
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

// Sign-in is email-only, so name/phone are usually empty on the account; the
// latest delivery address is where a buyer actually gave them.
function contactFromOrders(offers: UserRecord['offers']) {
  const address = offers.find((o) => o.shippingAddress)?.shippingAddress as {
    contactName?: string;
    phone?: string;
  } | null;
  return { name: address?.contactName, phone: address?.phone };
}

function toRow({ offers, ...user }: UserRecord) {
  const contact = contactFromOrders(offers);
  const statuses = offers.map((o) => o.transaction?.status);
  return {
    ...user,
    name: user.name ?? contact.name ?? null,
    phone: user.phone ?? contact.phone ?? null,
    offerCount: offers.filter((o) => o.kind === 'OFFER').length,
    purchaseCount: statuses.filter((s) => s && PAID.includes(s)).length,
    refundCount: statuses.filter((s) => s === 'REFUNDED').length,
    lastActivityAt: offers[0]?.createdAt ?? null,
  };
}

function statusWhere(status?: AccountStatusFilter): Prisma.UserWhereInput {
  if (!status) return {};
  return { deactivatedAt: status === 'active' ? null : { not: null } };
}

function activityWhere(
  activity?: CustomerActivityFilter,
): Prisma.UserWhereInput {
  switch (activity) {
    case 'purchased':
      return { offers: { some: PAID_OFFER } };
    case 'refunded':
      return { offers: { some: REFUNDED_OFFER } };
    case 'offer-only':
      return {
        offers: {
          some: {},
          none: { OR: [PAID_OFFER, REFUNDED_OFFER] },
        },
      };
    default:
      return { offers: { some: {} } };
  }
}

@Injectable()
export class UserAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsGateway,
  ) {}

  /** Every account (SUPERADMIN). */
  listUsers(query: UsersQueryDto) {
    return this.list(query, {
      ...(query.role && { role: query.role }),
      ...statusWhere(query.status),
    });
  }

  /**
   * Everyone who has bid on or bought a work (gallery admin, read-only).
   * Not scoped by organization: the platform runs a single gallery.
   */
  listCustomers(query: CustomersQueryDto) {
    return this.list(query, {
      ...statusWhere(query.status),
      ...activityWhere(query.activity),
    });
  }

  async setActive(userId: string, active: boolean) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, deactivatedAt: true },
    });
    if (!user) throw new NotFoundException('User not found');
    // Also covers deactivating yourself — nobody could undo that.
    if (user.role === UserRole.SUPERADMIN) {
      throw new ForbiddenException('A superadmin account cannot be changed');
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        deactivatedAt: active ? null : (user.deactivatedAt ?? new Date()),
      },
      select: { id: true, deactivatedAt: true },
    });
    if (!active) this.notifications.disconnectUser(userId);
    return updated;
  }

  private async list(
    query: UsersQueryDto | CustomersQueryDto,
    filters: Prisma.UserWhereInput,
  ) {
    const where: Prisma.UserWhereInput = {
      ...filters,
      ...containsSearch<Prisma.UserWhereInput>(query.search, (c) => [
        { email: c },
        { name: c },
        { phone: c },
      ]),
    };
    const page = await paginate(query, (args) =>
      this.prisma.$transaction([
        this.prisma.user.findMany({
          where,
          ...args,
          orderBy: { createdAt: 'desc' },
          select: USER_SELECT,
        }),
        this.prisma.user.count({ where }),
      ]),
    );
    return { ...page, items: page.items.map(toRow) };
  }
}
