import { NotFoundException } from '@nestjs/common';
import { BankAccountsService } from './bank-accounts.service';
import { PrismaService } from '../prisma/prisma.service';

describe('BankAccountsService', () => {
  let prisma: {
    bankAccount: {
      upsert: jest.Mock;
      findUnique: jest.Mock;
      deleteMany: jest.Mock;
    };
  };
  let service: BankAccountsService;

  beforeEach(() => {
    prisma = {
      bankAccount: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    service = new BankAccountsService(prisma as unknown as PrismaService);
  });

  it('stores one account per currency, IBAN normalized, text trimmed', async () => {
    await service.upsert('org-1', 'EUR', {
      bankName: ' Örnek Bank ',
      accountHolder: ' Galeri A.Ş. ',
      iban: 'tr33 0006 1005 1978 6457 8413 26',
    });
    const data = {
      bankName: 'Örnek Bank',
      accountHolder: 'Galeri A.Ş.',
      iban: 'TR330006100519786457841326',
    };
    expect(prisma.bankAccount.upsert).toHaveBeenCalledWith({
      where: {
        organizationId_currency: { organizationId: 'org-1', currency: 'EUR' },
      },
      create: { organizationId: 'org-1', currency: 'EUR', ...data },
      update: data,
    });
  });

  it('finds nothing for an artist without a gallery', async () => {
    await expect(service.findFor(null, 'TRY')).resolves.toBeNull();
    expect(prisma.bankAccount.findUnique).not.toHaveBeenCalled();
  });

  it('404s removing an account that is not there', async () => {
    prisma.bankAccount.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.remove('org-1', 'USD')).rejects.toThrow(
      NotFoundException,
    );
  });
});
