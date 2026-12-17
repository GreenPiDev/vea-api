import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma, RevenueSettings } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SUPPORTED_CURRENCIES } from '../common/currencies';
import { PAID_STATUSES } from '../offers/offer-rules';
import { BANK_TRANSFER_PROVIDER } from '../payments/providers';
import { DEFAULT_REVENUE_RATES } from './revenue-defaults';
import {
  calculateRevenueSplit,
  fromRevenueSnapshot,
  rateProblems,
  RevenueSplitError,
  toRevenueSnapshot,
  type RevenueMethod,
  type RevenueRates,
  type RevenueSnapshot,
  type RevenueSplit,
} from './revenue-split';
import type { UpdateRevenueSettingsDto } from './dto/update-revenue-settings.dto';

/** Largest fixed fee accepted from the panel: 1.000,00 in any currency. */
const MAX_FIXED_FEE = 100_000;
const HISTORY_SIZE = 20;

/** Rates as the API sends them: fixed fees as numbers, per supported currency. */
export interface RevenueRatesView {
  artistShareBps: number;
  cardFeeBps: number;
  cardFixedFees: Record<string, bigint>;
  buyerFeeShareBps: number;
  agoraShareBps: number;
  greenPiTaxBps: number;
}

/** What a buyer pays by each method (availability / quote). */
export interface PurchaseQuote {
  card: { buyerFee: bigint; total: bigint } | null;
  bankTransfer: { total: bigint };
}

/** The parts of a split worth totalling, in order. */
const TOTAL_KEYS = [
  'price',
  'buyerFee',
  'total',
  'providerFee',
  'poolFee',
  'artistShare',
  'pool',
  'netPool',
  'agoraShare',
  'greenPiShare',
  'greenPiTax',
  'greenPiNet',
] as const satisfies readonly (keyof RevenueSplit)[];
type Totals = Record<(typeof TOTAL_KEYS)[number], bigint>;

function readFixedFees(json: Prisma.JsonValue): Record<string, bigint> {
  const fees: Record<string, bigint> = {};
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    for (const [currency, value] of Object.entries(json)) {
      try {
        fees[currency] = BigInt(value as string | number);
      } catch {
        // A broken entry counts as no fixed fee rather than breaking checkout.
      }
    }
  }
  return fees;
}

function toRates(row: RevenueSettings): RevenueRates {
  return {
    artistShareBps: row.artistShareBps,
    cardFeeBps: row.cardFeeBps,
    cardFixedFees: readFixedFees(row.cardFixedFees),
    buyerFeeShareBps: row.buyerFeeShareBps,
    agoraShareBps: row.agoraShareBps,
    greenPiTaxBps: row.greenPiTaxBps,
  };
}

/** Every supported currency listed, 0 where none is set. */
function ratesView(rates: RevenueRates): RevenueRatesView {
  const cardFixedFees: Record<string, bigint> = {};
  for (const currency of SUPPORTED_CURRENCIES) {
    cardFixedFees[currency] = rates.cardFixedFees[currency] ?? 0n;
  }
  return { ...rates, cardFixedFees };
}

/**
 * Revenue sharing ("Gelir Dağılımı"): the current rates (panel-editable,
 * versioned), the split applied to each new purchase, and the report of
 * what completed sales brought each party.
 */
@Injectable()
export class RevenueService {
  constructor(private readonly prisma: PrismaService) {}

  /** The rates new sales use: the newest saved set, else the defaults. */
  async currentRates(): Promise<RevenueRates> {
    const row = await this.prisma.revenueSettings.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    return row ? toRates(row) : DEFAULT_REVENUE_RATES;
  }

  /** The split of a purchase at today's rates, and its snapshot for the order. */
  async splitFor(
    price: bigint,
    currency: string,
    method: RevenueMethod,
  ): Promise<{ split: RevenueSplit; snapshot: RevenueSnapshot }> {
    const rates = await this.currentRates();
    const split = calculateRevenueSplit(price, currency, method, rates);
    return { split, snapshot: toRevenueSnapshot(split, rates) };
  }

  /** What the buyer would pay by card / by transfer — shown before buying. */
  async quote(price: bigint, currency: string): Promise<PurchaseQuote> {
    const rates = await this.currentRates();
    let card: PurchaseQuote['card'] = null;
    try {
      const split = calculateRevenueSplit(price, currency, 'CARD', rates);
      card = { buyerFee: split.buyerFee, total: split.total };
    } catch (error) {
      if (!(error instanceof RevenueSplitError)) throw error;
    }
    return { card, bankTransfer: { total: price } };
  }

  async getSettings() {
    const rows = await this.prisma.revenueSettings.findMany({
      orderBy: { createdAt: 'desc' },
      take: HISTORY_SIZE,
      include: { createdBy: { select: { email: true, name: true } } },
    });
    const history = rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      rates: ratesView(toRates(row)),
    }));
    return {
      rates: ratesView(rows[0] ? toRates(rows[0]) : DEFAULT_REVENUE_RATES),
      defaults: ratesView(DEFAULT_REVENUE_RATES),
      updatedAt: rows[0]?.createdAt ?? null,
      history,
    };
  }

  async updateSettings(dto: UpdateRevenueSettingsDto, userId: string) {
    const cardFixedFees: Record<string, bigint> = {};
    for (const [currency, value] of Object.entries(dto.cardFixedFees ?? {})) {
      if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(currency)) {
        throw new BadRequestException(`Unsupported currency ${currency}`);
      }
      if (!Number.isInteger(value) || value < 0 || value > MAX_FIXED_FEE) {
        throw new BadRequestException(`Invalid fixed fee for ${currency}`);
      }
      cardFixedFees[currency] = BigInt(value);
    }
    const rates: RevenueRates = {
      artistShareBps: dto.artistShareBps,
      cardFeeBps: dto.cardFeeBps,
      cardFixedFees,
      buyerFeeShareBps: dto.buyerFeeShareBps,
      agoraShareBps: dto.agoraShareBps,
      greenPiTaxBps: dto.greenPiTaxBps,
    };
    const problems = rateProblems(rates);
    if (problems.length) throw new BadRequestException(problems.join('; '));

    await this.prisma.revenueSettings.create({
      data: {
        ...rates,
        cardFixedFees: Object.fromEntries(
          Object.entries(cardFixedFees).map(([c, v]) => [c, v.toString()]),
        ),
        createdById: userId,
      },
    });
    return this.getSettings();
  }

  /** A worked example for the panel's calculator, at today's rates. */
  async preview(price: bigint, currency: string) {
    const rates = await this.currentRates();
    const run = (method: RevenueMethod) => {
      try {
        return calculateRevenueSplit(price, currency, method, rates);
      } catch (error) {
        if (error instanceof RevenueSplitError) return null;
        throw error;
      }
    };
    return { card: run('CARD'), bankTransfer: run('BANK_TRANSFER') };
  }

  /**
   * Every paid purchase of the gallery's artists with its stored split,
   * newest first, and the totals per currency (amounts in different
   * currencies are never added up). Orders sold before revenue sharing
   * existed have no split: listed, counted apart, left out of the totals.
   */
  async report(organizationId: string) {
    const orders = await this.prisma.offer.findMany({
      where: {
        kind: 'BUY_NOW',
        status: { in: PAID_STATUSES },
        artwork: { artistProfile: { user: { organizationId } } },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        transaction: { select: { provider: true, heldAt: true } },
        payout: { select: { paidAt: true } },
        artwork: {
          select: {
            id: true,
            title: true,
            artistDisplayName: true,
            artistProfile: { select: { displayName: true } },
          },
        },
      },
    });

    const totals = new Map<string, { count: number } & Totals>();
    let withoutSplit = 0;
    const rows = orders.map((order) => {
      const stored = fromRevenueSnapshot(order.revenueSplit);
      if (stored) {
        const sum =
          totals.get(order.currency) ??
          ({
            count: 0,
            ...Object.fromEntries(TOTAL_KEYS.map((k) => [k, 0n])),
          } as { count: number } & Totals);
        sum.count += 1;
        for (const key of TOTAL_KEYS) sum[key] += stored.split[key];
        totals.set(order.currency, sum);
      } else {
        withoutSplit += 1;
      }
      return {
        id: order.id,
        status: order.status,
        currency: order.currency,
        amount: order.amount,
        paymentMethod:
          order.transaction?.provider === BANK_TRANSFER_PROVIDER
            ? 'BANK_TRANSFER'
            : 'CARD',
        paidAt: order.transaction?.heldAt ?? order.createdAt,
        artistPaidAt: order.payout?.paidAt ?? null,
        artwork: {
          id: order.artwork.id,
          title: order.artwork.title,
          artistName:
            order.artwork.artistDisplayName ||
            order.artwork.artistProfile.displayName,
        },
        split: stored?.split ?? null,
        rates: stored?.rates ?? null,
      };
    });

    return {
      rows,
      totals: [...totals.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, sum]) => ({ currency, ...sum })),
      withoutSplit,
    };
  }
}
