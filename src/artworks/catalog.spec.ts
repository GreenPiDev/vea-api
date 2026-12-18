import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { catalogOrderBy, catalogWhere, splitPage } from './catalog';
import { CatalogQueryDto } from './dto/catalog-query.dto';

describe('splitPage', () => {
  const page = (n: number) => splitPage({ page: n, pageSize: 10 }, 13, 9);

  it('reads only the first list while it fills the page', () => {
    expect(page(1)).toEqual({
      first: { skip: 0, take: 10 },
      second: { skip: 0, take: 0 },
    });
  });

  it('fills the rest of the page where the lists meet from the second', () => {
    expect(page(2)).toEqual({
      first: { skip: 10, take: 3 },
      second: { skip: 0, take: 7 },
    });
  });

  it('goes on in the second list, and past the end reads nothing', () => {
    expect(page(3).first.take).toBe(0);
    expect(page(3).second).toEqual({ skip: 7, take: 2 });
    expect(page(4).first.take + page(4).second.take).toBe(0);
  });

  it('shows every row exactly once', () => {
    const rows = [1, 2, 3].flatMap((n) => {
      const { first, second } = page(n);
      return [
        ...Array.from({ length: first.take }, (_, i) => first.skip + i),
        ...Array.from({ length: second.take }, (_, i) => 13 + second.skip + i),
      ];
    });
    expect(rows).toEqual(Array.from({ length: 22 }, (_, i) => i));
  });
});

describe('catalogWhere', () => {
  it('never lists drafts or archived works', () => {
    expect(JSON.stringify(catalogWhere({}, null))).not.toMatch(
      /DRAFT|ARCHIVED/,
    );
  });
});

describe('catalogWhere price limits', () => {
  const rates = { TRY: 1, USD: 50, EUR: 60, GBP: 70 };
  const limits = { currency: 'TRY', minPrice: 6001, maxPrice: 12000 } as const;
  const priceOf = (where: ReturnType<typeof catalogWhere>) =>
    (where.AND as { OR?: unknown }[])[1].OR;

  it('reads the limits in every currency at the rate', () => {
    expect(priceOf(catalogWhere(limits, rates))).toEqual([
      { currency: 'TRY', priceAmount: { gte: 6001, lte: 12000 } },
      { currency: 'USD', priceAmount: { gte: 121, lte: 240 } },
      { currency: 'EUR', priceAmount: { gte: 101, lte: 200 } },
      { currency: 'GBP', priceAmount: { gte: 86, lte: 171 } },
    ]);
  });

  it('compares only the same currency while there are no rates', () => {
    expect(priceOf(catalogWhere(limits, null))).toEqual([
      { currency: 'TRY', priceAmount: { gte: 6001, lte: 12000 } },
    ]);
  });

  it('does not filter by currency on its own', () => {
    expect(priceOf(catalogWhere({ currency: 'EUR' }, rates))).toBeUndefined();
  });
});

describe('catalogOrderBy', () => {
  it('compares prices only within a currency', () => {
    expect(catalogOrderBy('priceAsc').slice(0, 2)).toEqual([
      { currency: 'asc' },
      { priceAmount: 'asc' },
    ]);
  });
});

describe('CatalogQueryDto', () => {
  const errors = (plain: Record<string, unknown>) =>
    validateSync(plainToInstance(CatalogQueryDto, plain)).map(
      (e) => e.property,
    );

  it('accepts an empty query and a full one', () => {
    expect(errors({})).toEqual([]);
    expect(
      errors({
        category: 'PAINTING',
        orientation: 'PORTRAIT',
        size: 'small',
        currency: 'TRY',
        minPrice: '100',
        maxPrice: '5000',
        availability: 'forSale',
        sort: 'priceDesc',
      }),
    ).toEqual([]);
  });

  it('refuses a price limit without a currency', () => {
    expect(errors({ minPrice: '100' })).toEqual(['currency']);
  });

  it('refuses unknown values', () => {
    expect(errors({ sort: 'random' })).toEqual(['sort']);
    expect(errors({ category: 'X' })).toEqual(['category']);
  });
});
