import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import {
  CreateAddressDto,
  UpdateAddressDto,
  UpdateProfileDto,
} from './dto/account.dto';

export const MAX_ADDRESSES = 20;

/** The signed-in user's own profile and address book. */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const { phone } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { phone: true },
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        name: `${dto.firstName} ${dto.lastName}`,
        phone: dto.phone,
        // A verified number stops being one when it changes.
        ...(dto.phone !== phone && { phoneVerifiedAt: null }),
      },
    });
    return this.users.findAccount(userId);
  }

  listAddresses(userId: string) {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  createAddress(userId: string, dto: CreateAddressDto) {
    return this.withUserLock(userId, async (tx) => {
      const count = await tx.address.count({ where: { userId } });
      if (count >= MAX_ADDRESSES) {
        throw new ConflictException('Address book is full');
      }
      // The first one is the default whether asked or not.
      const isDefault = count === 0 || dto.isDefault === true;
      if (isDefault) await this.clearDefault(tx, userId);
      return tx.address.create({ data: { ...dto, isDefault, userId } });
    });
  }

  updateAddress(userId: string, id: string, dto: UpdateAddressDto) {
    return this.withUserLock(userId, async (tx) => {
      await this.ownOrThrow(tx, userId, id);
      const { isDefault, ...fields } = dto;
      // Only ever moved to another address, never just switched off.
      if (isDefault) await this.clearDefault(tx, userId);
      return tx.address.update({
        where: { id },
        data: { ...fields, ...(isDefault && { isDefault: true }) },
      });
    });
  }

  /** Past orders are unaffected: they keep their own copy of the address. */
  deleteAddress(userId: string, id: string): Promise<void> {
    return this.withUserLock(userId, async (tx) => {
      const address = await this.ownOrThrow(tx, userId, id);
      await tx.address.delete({ where: { id } });
      if (!address.isDefault) return;
      const next = await tx.address.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      if (next) {
        await tx.address.update({
          where: { id: next.id },
          data: { isDefault: true },
        });
      }
    });
  }

  /** One change to a user's address book at a time: exactly one default, and the cap holds. */
  private withUserLock<T>(
    userId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      return work(tx);
    });
  }

  private async ownOrThrow(
    tx: Prisma.TransactionClient,
    userId: string,
    id: string,
  ) {
    const address = await tx.address.findFirst({ where: { id, userId } });
    if (!address) throw new NotFoundException('Address not found');
    return address;
  }

  private clearDefault(tx: Prisma.TransactionClient, userId: string) {
    return tx.address.updateMany({
      where: { userId, isDefault: true },
      data: { isDefault: false },
    });
  }
}
