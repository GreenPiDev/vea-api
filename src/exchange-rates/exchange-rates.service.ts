import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { parseTcmbRates, toTryRates, type TryRates } from './rates';

// Free, official, no key. Published once each weekday (~15:30); on other days
// the address keeps serving the last one.
const TCMB_URL = 'https://www.tcmb.gov.tr/kurlar/today.xml';
const REFRESH_INTERVAL_MS = 3 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

@Injectable()
export class ExchangeRatesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExchangeRatesService.name);
  private timer?: NodeJS.Timeout;
  private rates: TryRates | null = null;

  constructor(private readonly prisma: PrismaService) {}

  // The last stored rates right away; TCMB in the background, so a slow or
  // unreachable TCMB never holds up the start.
  async onModuleInit() {
    const rows = await this.prisma.exchangeRate.findMany();
    const stored = new Map(rows.map((r) => [r.currency, r.tryRate]));
    this.rates = toTryRates((currency) => stored.get(currency));
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Null until TCMB has been reached for the first time ever. */
  current(): TryRates | null {
    return this.rates;
  }

  /** Any failure keeps the rates we have. */
  async refresh(): Promise<void> {
    try {
      const res = await fetch(TCMB_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rates = parseTcmbRates(await res.text());
      if (!rates) throw new Error('unexpected content');
      this.rates = rates;
      await this.prisma.$transaction(
        Object.entries(rates)
          .filter(([currency]) => currency !== 'TRY')
          .map(([currency, tryRate]) =>
            this.prisma.exchangeRate.upsert({
              where: { currency },
              create: { currency, tryRate },
              update: { tryRate },
            }),
          ),
      );
    } catch (err) {
      this.logger.warn(`Exchange rates not refreshed: ${String(err)}`);
    }
  }
}
