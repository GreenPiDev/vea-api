import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeIban } from '../common/iban';
import type { UpsertBankAccountDto } from './dto/upsert-bank-account.dto';

/**
 * The gallery's bank accounts, one per currency — where a buyer paying by
 * bank transfer sends the money (the account matching the artwork's currency).
 * Managed by the gallery's admins in the panel ("Banka Bilgileri").
 */
@Injectable()
export class BankAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  listForOrganization(organizationId: string) {
    return this.prisma.bankAccount.findMany({
      where: { organizationId },
      orderBy: { currency: 'asc' },
    });
  }

  /** The account a transfer in `currency` goes to, or null (no bank transfer for that currency). */
  findFor(organizationId: string | null, currency: string) {
    if (!organizationId) return Promise.resolve(null);
    return this.prisma.bankAccount.findUnique({
      where: { organizationId_currency: { organizationId, currency } },
    });
  }

  upsert(organizationId: string, currency: string, dto: UpsertBankAccountDto) {
    const data = {
      bankName: dto.bankName.trim(),
      accountHolder: dto.accountHolder.trim(),
      iban: normalizeIban(dto.iban),
    };
    return this.prisma.bankAccount.upsert({
      where: { organizationId_currency: { organizationId, currency } },
      create: { organizationId, currency, ...data },
      update: data,
    });
  }

  async remove(organizationId: string, currency: string) {
    const { count } = await this.prisma.bankAccount.deleteMany({
      where: { organizationId, currency },
    });
    if (count === 0) throw new NotFoundException('Bank account not found');
  }
}
