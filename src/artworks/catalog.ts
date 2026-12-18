import type { Prisma } from '@prisma/client';
import { containsSearch, pageArgs } from '../common/pagination/paginate';
import type { PageArgs, PageQuery } from '../common/pagination/paginate';
import { SUPPORTED_CURRENCIES } from '../common/currencies';
import { convert, type TryRates } from '../exchange-rates/rates';
import { SOLD_FOR_DISPLAY_OFFER_WHERE } from '../offers/offer-rules';
import type {
  CatalogQueryDto,
  CatalogSize,
  CatalogSort,
} from './dto/catalog-query.dto';

// The "Eserler" page's query, as pure functions.

/** Reads as sold to visitors — same rule as `hasApprovedOffer`, plus a completed sale. */
export const SOLD_WHERE: Prisma.ArtworkWhereInput = {
  OR: [{ status: 'SOLD' }, { offers: { some: SOLD_FOR_DISPLAY_OFFER_WHERE } }],
};

/** The exhibition a visitor can walk into to see the work (live ones only). */
export const ON_SHOW_LINK = {
  where: { exhibition: { deletedAt: null, status: 'ACTIVE' } },
  select: { exhibition: { select: { id: true, title: true } } },
  take: 1,
} satisfies Prisma.Artwork$exhibitionLinksArgs;

const SMALL_MAX_CM = 60;
const MEDIUM_MAX_CM = 120;

const fitsWithin = (cm: number): Prisma.ArtworkWhereInput => ({
  heightCm: { lte: cm },
  widthCm: { lte: cm },
});

const SIZE_WHERE: Record<CatalogSize, Prisma.ArtworkWhereInput> = {
  small: fitsWithin(SMALL_MAX_CM),
  medium: {
    AND: [fitsWithin(MEDIUM_MAX_CM), { NOT: fitsWithin(SMALL_MAX_CM) }],
  },
  large: { NOT: fitsWithin(MEDIUM_MAX_CM) },
};

/**
 * The price limits as they read in each currency. Without rates (TCMB never
 * reached yet) only works in the limits' own currency can be compared.
 */
function priceWhere(
  { currency, minPrice, maxPrice }: PriceLimits,
  rates: TryRates | null,
): Prisma.ArtworkWhereInput {
  if (!currency || (minPrice === undefined && maxPrice === undefined)) {
    return {};
  }
  const limit = (
    amount: number | undefined,
    to: string,
    round: (n: number) => number,
  ) =>
    amount === undefined
      ? undefined
      : Math.min(
          round(rates ? convert(amount, currency, to, rates) : amount),
          Number.MAX_SAFE_INTEGER,
        );
  const currencies: readonly string[] = rates
    ? SUPPORTED_CURRENCIES
    : [currency];
  return {
    OR: currencies.map((to) => ({
      currency: to,
      priceAmount: {
        gte: limit(minPrice, to, Math.ceil),
        lte: limit(maxPrice, to, Math.floor),
      },
    })),
  };
}

type PriceLimits = Pick<CatalogQueryDto, 'currency' | 'minPrice' | 'maxPrice'>;

/** Everything but the sold / for sale split. */
export function catalogWhere(
  query: Omit<CatalogQueryDto, 'page' | 'pageSize' | 'sort'>,
  rates: TryRates | null,
): Prisma.ArtworkWhereInput {
  return {
    AND: [
      {
        status: { in: ['LISTED', 'IN_EXHIBITION', 'SOLD'] },
        category: query.category,
        orientation: query.orientation,
      },
      priceWhere(query, rates),
      query.size ? SIZE_WHERE[query.size] : {},
      containsSearch(query.search, (c) => [
        { title: c },
        { artistDisplayName: c },
        { technique: c },
      ]),
    ],
  };
}

interface PricedRow {
  id: string;
  currency: string;
  priceAmount: bigint;
}

/** Ids by price across currencies, at today's rate; id breaks ties. */
export function idsByPrice(
  rows: PricedRow[],
  sort: CatalogSort,
  rates: TryRates,
): string[] {
  const direction = sort === 'priceAsc' ? 1 : -1;
  return rows
    .map(({ id, currency, priceAmount }) => ({
      id,
      price: convert(Number(priceAmount), currency, 'TRY', rates),
    }))
    .sort((a, b) => direction * (a.price - b.price) || (a.id < b.id ? 1 : -1))
    .map((row) => row.id);
}

/**
 * The database's own order. By price it can only compare within a currency —
 * used while there are no exchange rates (see idsByPrice). id breaks ties, so no work repeats or goes missing between two pages.
 */
export function catalogOrderBy(
  sort: CatalogSort,
): Prisma.ArtworkOrderByWithRelationInput[] {
  if (sort === 'newest') return [{ createdAt: 'desc' }, { id: 'desc' }];
  return [
    { currency: 'asc' },
    { priceAmount: sort === 'priceAsc' ? 'asc' : 'desc' },
    { id: 'desc' },
  ];
}

/** One page over two lists laid end to end: what to read from each. */
export function splitPage(
  query: PageQuery,
  firstCount: number,
  secondCount: number,
): { first: PageArgs; second: PageArgs } {
  const { skip, take } = pageArgs(query);
  const part = (from: number, count: number): PageArgs => {
    const start = Math.min(Math.max(skip - from, 0), count);
    const end = Math.min(Math.max(skip + take - from, 0), count);
    return { skip: start, take: end - start };
  };
  return { first: part(0, firstCount), second: part(firstCount, secondCount) };
}
