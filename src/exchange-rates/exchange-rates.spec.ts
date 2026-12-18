import type { PrismaService } from '../prisma/prisma.service';
import { ExchangeRatesService } from './exchange-rates.service';
import { convert, parseTcmbRates } from './rates';

const currency = (code: string, unit: number, selling: string) => `
	<Currency CrossOrder="0" Kod="${code}" CurrencyCode="${code}">
			<Unit>${unit}</Unit>
			<ForexBuying>1.0</ForexBuying>
			<ForexSelling>${selling}</ForexSelling>
	</Currency>`;
const XML = `<Tarih_Date>${currency('USD', 1, '50.5')}${currency('EUR', 1, '60')}${currency('GBP', 100, '7000')}</Tarih_Date>`;
const RATES = { TRY: 1, USD: 50.5, EUR: 60, GBP: 70 };

describe('parseTcmbRates', () => {
  it('reads the selling rate per one unit', () => {
    expect(parseTcmbRates(XML)).toEqual(RATES);
  });

  it('refuses a file with a currency missing or empty', () => {
    expect(parseTcmbRates(currency('USD', 1, '50'))).toBeNull();
    expect(parseTcmbRates(XML.replace('60', ''))).toBeNull();
    expect(parseTcmbRates('<html>error</html>')).toBeNull();
  });
});

describe('convert', () => {
  it('goes through TRY, and leaves the same currency exact', () => {
    expect(convert(100, 'EUR', 'TRY', RATES)).toBe(6000);
    expect(convert(6000, 'TRY', 'EUR', RATES)).toBe(100);
    expect(convert(12345, 'USD', 'USD', RATES)).toBe(12345);
  });
});

describe('ExchangeRatesService', () => {
  const stored = [
    { currency: 'USD', tryRate: 1 },
    { currency: 'EUR', tryRate: 2 },
    { currency: 'GBP', tryRate: 3 },
  ];
  const prisma = {
    exchangeRate: {
      findMany: () => Promise.resolve(stored),
      upsert: jest.fn(),
    },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const service = new ExchangeRatesService(prisma as unknown as PrismaService);
  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('keeps the stored rates when TCMB is unreachable, takes new ones when it answers', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('offline'));
    await service.onModuleInit();
    await service.refresh();
    expect(service.current()).toEqual({ TRY: 1, USD: 1, EUR: 2, GBP: 3 });

    fetchMock.mockResolvedValue(new Response(XML));
    await service.refresh();
    expect(service.current()).toEqual(RATES);
    expect(prisma.exchangeRate.upsert).toHaveBeenCalledTimes(3);
  });
});
