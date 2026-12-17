import { BadRequestException } from '@nestjs/common';
import { RevenueService } from './revenue.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_REVENUE_RATES } from './revenue-defaults';
import { calculateRevenueSplit, toRevenueSnapshot } from './revenue-split';
import type { UpdateRevenueSettingsDto } from './dto/update-revenue-settings.dto';

const savedRow = {
  id: 'rs-1',
  artistShareBps: 7500,
  cardFeeBps: 300,
  cardFixedFees: { TRY: '50', EUR: '10' },
  buyerFeeShareBps: 0,
  agoraShareBps: 9000,
  greenPiTaxBps: 2000,
  createdAt: new Date('2026-12-16T10:00:00Z'),
  createdById: 'admin-1',
  createdBy: { email: 'admin@example.com', name: 'Admin' },
};

const dto: UpdateRevenueSettingsDto = {
  artistShareBps: 8000,
  cardFeeBps: 429,
  cardFixedFees: { TRY: 25, EUR: 0 },
  buyerFeeShareBps: 5000,
  agoraShareBps: 8500,
  greenPiTaxBps: 2500,
};

function stored(price: bigint, method: 'CARD' | 'BANK_TRANSFER') {
  const split = calculateRevenueSplit(
    price,
    'TRY',
    method,
    DEFAULT_REVENUE_RATES,
  );
  return {
    split,
    json: JSON.parse(
      JSON.stringify(toRevenueSnapshot(split, DEFAULT_REVENUE_RATES)),
    ) as object,
  };
}

describe('RevenueService', () => {
  let prisma: {
    revenueSettings: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
    };
    offer: { findMany: jest.Mock };
  };
  let service: RevenueService;

  beforeEach(() => {
    prisma = {
      revenueSettings: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
      },
      offer: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new RevenueService(prisma as unknown as PrismaService);
  });

  it('uses the defaults until a rate set is saved, then the newest one', async () => {
    await expect(service.currentRates()).resolves.toEqual(
      DEFAULT_REVENUE_RATES,
    );
    prisma.revenueSettings.findFirst.mockResolvedValue(savedRow);
    await expect(service.currentRates()).resolves.toEqual({
      artistShareBps: 7500,
      cardFeeBps: 300,
      cardFixedFees: { TRY: 50n, EUR: 10n },
      buyerFeeShareBps: 0,
      agoraShareBps: 9000,
      greenPiTaxBps: 2000,
    });
    expect(prisma.revenueSettings.findFirst).toHaveBeenCalledWith({
      orderBy: { createdAt: 'desc' },
    });
  });

  it('quotes the card total and the plain price for a transfer', async () => {
    await expect(service.quote(10_000_000n, 'TRY')).resolves.toEqual({
      card: { buyerFee: 219_215n, total: 10_219_215n },
      bankTransfer: { total: 10_000_000n },
    });
  });

  it('settings list every supported currency, 0 where no fixed fee is set', async () => {
    const settings = await service.getSettings();
    expect(settings.rates.cardFixedFees).toEqual({
      TRY: 25n,
      USD: 0n,
      EUR: 0n,
      GBP: 0n,
    });
    expect(settings.updatedAt).toBeNull();
  });

  it('saving adds a new row (history), never edits the old one', async () => {
    await service.updateSettings(dto, 'admin-1');
    expect(prisma.revenueSettings.create).toHaveBeenCalledWith({
      data: {
        artistShareBps: 8000,
        cardFeeBps: 429,
        cardFixedFees: { TRY: '25', EUR: '0' },
        buyerFeeShareBps: 5000,
        agoraShareBps: 8500,
        greenPiTaxBps: 2500,
        createdById: 'admin-1',
      },
    });
  });

  it.each([
    ['an unsupported currency', { cardFixedFees: { JPY: 1 } }],
    ['a negative fixed fee', { cardFixedFees: { TRY: -1 } }],
    ['a fractional fixed fee', { cardFixedFees: { TRY: 2.5 } }],
    ['a 100 % card fee', { cardFeeBps: 10_000 }],
  ])('refuses %s', async (_, override) => {
    await expect(
      service.updateSettings({ ...dto, ...override }, 'admin-1'),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.revenueSettings.create).not.toHaveBeenCalled();
  });

  it('report: only paid purchases of the gallery, totals per currency, older orders counted apart', async () => {
    const card = stored(10_000_000n, 'CARD');
    const transfer = stored(5_000_000n, 'BANK_TRANSFER');
    const base = {
      kind: 'BUY_NOW',
      status: 'PAYMENT_HELD',
      currency: 'TRY',
      createdAt: new Date('2026-12-16T09:00:00Z'),
      payout: null,
      artwork: {
        id: 'a',
        title: 'Eser',
        artistDisplayName: '',
        artistProfile: { displayName: 'Ressam' },
      },
    };
    prisma.offer.findMany.mockResolvedValue([
      {
        ...base,
        id: 'o-1',
        amount: 10_000_000n,
        revenueSplit: card.json,
        transaction: { provider: 'iyzico', heldAt: new Date() },
      },
      {
        ...base,
        id: 'o-2',
        amount: 5_000_000n,
        revenueSplit: transfer.json,
        transaction: { provider: 'bank_transfer', heldAt: new Date() },
      },
      {
        ...base,
        id: 'o-old',
        amount: 1_000_000n,
        revenueSplit: null,
        transaction: { provider: 'iyzico', heldAt: null },
      },
      {
        ...base,
        id: 'o-eur',
        amount: 100_000n,
        currency: 'EUR',
        revenueSplit: JSON.parse(
          JSON.stringify(
            toRevenueSnapshot(
              calculateRevenueSplit(
                100_000n,
                'EUR',
                'CARD',
                DEFAULT_REVENUE_RATES,
              ),
              DEFAULT_REVENUE_RATES,
            ),
          ),
        ) as object,
        transaction: { provider: 'iyzico', heldAt: new Date() },
      },
    ]);

    const report = await service.report('org-1');

    const [{ where }] = prisma.offer.findMany.mock.calls[0] as [
      { where: object },
    ];
    expect(where).toEqual({
      kind: 'BUY_NOW',
      status: { in: ['PAYMENT_HELD', 'SHIPPED', 'DELIVERED', 'RELEASED'] },
      artwork: { artistProfile: { user: { organizationId: 'org-1' } } },
    });
    expect(report.withoutSplit).toBe(1);
    expect(report.rows.map((r) => r.paymentMethod)).toEqual([
      'CARD',
      'BANK_TRANSFER',
      'CARD',
      'CARD',
    ]);
    expect(report.rows[0].artwork.artistName).toBe('Ressam');
    expect(report.totals.map((t) => t.currency)).toEqual(['EUR', 'TRY']);
    const tl = report.totals.find((t) => t.currency === 'TRY')!;
    expect(tl.count).toBe(2);
    expect(tl.price).toBe(15_000_000n);
    expect(tl.artistShare).toBe(12_000_000n);
    expect(tl.agoraShare).toBe(
      card.split.agoraShare + transfer.split.agoraShare,
    );
    expect(tl.greenPiNet).toBe(
      card.split.greenPiNet + transfer.split.greenPiNet,
    );
    expect(tl.total).toBe(card.split.total + 5_000_000n);
  });
});
