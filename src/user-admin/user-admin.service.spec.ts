import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserAdminService } from './user-admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';

describe('UserAdminService', () => {
  let prisma: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let disconnectUser: jest.Mock;
  let service: UserAdminService;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      $transaction: jest.fn((queries: Promise<unknown>[]) =>
        Promise.all(queries),
      ),
    };
    disconnectUser = jest.fn();
    service = new UserAdminService(
      prisma as unknown as PrismaService,
      { disconnectUser } as unknown as NotificationsGateway,
    );
  });

  describe('setActive', () => {
    it('deactivates and drops the open sockets', async () => {
      prisma.user.findUnique.mockResolvedValue({
        role: 'VISITOR',
        deactivatedAt: null,
      });
      await service.setActive('u1', false);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { deactivatedAt: expect.any(Date) as Date },
        }),
      );
      expect(disconnectUser).toHaveBeenCalledWith('u1');
    });

    it('reactivates', async () => {
      prisma.user.findUnique.mockResolvedValue({
        role: 'SELLER',
        deactivatedAt: new Date(),
      });
      await service.setActive('u1', true);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { deactivatedAt: null } }),
      );
      expect(disconnectUser).not.toHaveBeenCalled();
    });

    it('refuses to change a superadmin', async () => {
      prisma.user.findUnique.mockResolvedValue({ role: 'SUPERADMIN' });
      await expect(service.setActive('u1', false)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('404s for an unknown user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.setActive('u1', false)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('counts activity and falls back to the delivery contact', async () => {
    const at = new Date('2026-12-01');
    const offer = (kind: string, status?: string, address?: object) => ({
      kind,
      createdAt: at,
      shippingAddress: address ?? null,
      transaction: status ? { status } : null,
    });
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'u1',
        email: 'a@example.com',
        name: null,
        phone: null,
        offers: [
          offer('BUY_NOW', 'HELD', { contactName: 'Ada', phone: '+900' }),
          offer('OFFER'),
          offer('BUY_NOW', 'REFUNDED'),
          offer('BUY_NOW', 'PENDING'),
        ],
      },
    ]);
    prisma.user.count.mockResolvedValue(1);

    const page = await service.listCustomers({ page: 1, pageSize: 20 });

    expect(page.items[0]).toMatchObject({
      name: 'Ada',
      phone: '+900',
      offerCount: 1,
      purchaseCount: 1,
      refundCount: 1,
      lastActivityAt: at,
    });
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { offers: { some: {} } } }),
    );
  });
});
