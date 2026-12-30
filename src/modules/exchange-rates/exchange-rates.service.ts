import { prisma } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AuthError, RequestValidationError } from '../auth/auth.errors.js';
import { createFrankfurterClient, type RateCurrencyCode } from './exchange-rates.provider.js';

const currencies = ['USD', 'COP', 'PEN', 'ARS'] as const;
const providerName = 'frankfurter';
const day = 86400000;

type StoredRate = {
  quoteCurrencyCode: string;
  rate: string | Prisma.Decimal;
  referenceDate: Date;
  fetchedAt: Date;
  expiresAt: Date;
};

function unavailable(): AuthError {
  return new AuthError(
    503,
    'RATES_UNAVAILABLE',
    'Las tasas de cambio no están disponibles temporalmente.',
  );
}

function invalidBase(): RequestValidationError {
  return new RequestValidationError([
    { field: 'base', message: 'Selecciona una moneda base válida y activa.' },
  ]);
}

function serializeRates(rows: StoredRate[], quotes: RateCurrencyCode[], now: Date) {
  try {
    const time = now.getTime();
    const utcDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

    if (
      !Number.isFinite(time) ||
      rows.length !== quotes.length ||
      new Set(rows.map((row) => row.quoteCurrencyCode)).size !== rows.length
    )
      return null;

    return rows
      .map((row) => {
        if (!quotes.some((quote) => quote === row.quoteCurrencyCode)) throw unavailable();

        const reference = row.referenceDate.getTime();
        const fetched = row.fetchedAt.getTime();
        const expires = row.expiresAt.getTime();
        const decimal = new Prisma.Decimal(row.rate);

        if (!decimal.isFinite() || decimal.lte(0) || decimal.gte('1000000000000'))
          throw unavailable();

        const rate = decimal.toFixed(12, Prisma.Decimal.ROUND_HALF_UP);

        if (
          ![reference, fetched, expires].every(Number.isFinite) ||
          reference % day !== 0 ||
          reference > utcDay ||
          reference < utcDay - 7 * day ||
          fetched < reference ||
          fetched > time ||
          expires <= time ||
          expires <= fetched ||
          expires > fetched + 3600000 ||
          expires > reference + 8 * day ||
          !decimal.eq(rate)
        )
          throw unavailable();

        return {
          quoteCurrencyCode: row.quoteCurrencyCode as RateCurrencyCode,
          rate,
          referenceDate: row.referenceDate.toISOString().slice(0, 10),
          fetchedAt: row.fetchedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        };
      })
      .sort((a, b) => a.quoteCurrencyCode.localeCompare(b.quoteCurrencyCode));
  } catch {
    return null;
  }
}

export function createExchangeRatesService(
  provider: Pick<
    ReturnType<typeof createFrankfurterClient>,
    'fetchRates'
  > = createFrankfurterClient(),
  now: () => Date = () => new Date(),
) {
  async function load(base: RateCurrencyCode) {
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '6000ms'`;

          // Un bloqueo por base coordina también procesos distintos del backend.
          const lockKey = currencies.indexOf(base) + 1;

          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(1937012068, ${lockKey}::integer)::text
          `;

          const active = await tx.$queryRaw<{ code: RateCurrencyCode }[]>`
            SELECT "code" FROM "Currency"
            WHERE "active" = true AND "code" IN ('USD', 'COP', 'PEN', 'ARS')
            ORDER BY "code" FOR SHARE
          `;

          if (!active.some((currency) => currency.code === base)) throw invalidBase();

          const quotes = active.map((currency) => currency.code).filter((code) => code !== base);

          if (quotes.length === 0)
            return { baseCurrencyCode: base, provider: providerName, rates: [] };

          const cached = await tx.exchangeRate.findMany({
            where: {
              baseCurrencyCode: base,
              provider: providerName,
              quoteCurrencyCode: { in: quotes },
            },
            orderBy: { quoteCurrencyCode: 'asc' },
            select: {
              quoteCurrencyCode: true,
              rate: true,
              referenceDate: true,
              fetchedAt: true,
              expiresAt: true,
            },
          });

          const validCache = serializeRates(cached, quotes, now());

          if (validCache)
            return { baseCurrencyCode: base, provider: providerName, rates: validCache };

          const fresh = await provider.fetchRates(base, quotes);

          if (!serializeRates(fresh, quotes, now())) throw unavailable();

          // Todas las tasas se guardan dentro de la misma transacción.
          for (const row of fresh) {
            await tx.exchangeRate.upsert({
              where: {
                baseCurrencyCode_quoteCurrencyCode_provider: {
                  baseCurrencyCode: base,
                  quoteCurrencyCode: row.quoteCurrencyCode,
                  provider: providerName,
                },
              },
              create: { baseCurrencyCode: base, provider: providerName, ...row },
              update: {
                rate: row.rate,
                referenceDate: row.referenceDate,
                fetchedAt: row.fetchedAt,
                expiresAt: row.expiresAt,
              },
            });
          }

          const rates = serializeRates(fresh, quotes, now());

          if (!rates) throw unavailable();

          return { baseCurrencyCode: base, provider: providerName, rates };
        },
        { maxWait: 10000, timeout: 15000 },
      );

      // La confirmación de la transacción tampoco amplía la vigencia.
      if (result.rates.some((rate) => Date.parse(rate.expiresAt) <= now().getTime()))
        throw unavailable();

      return result;
    } catch (error) {
      if (error instanceof RequestValidationError) throw error;
      throw unavailable();
    }
  }

  const inFlight = new Map<RateCurrencyCode, ReturnType<typeof load>>();

  function getExchangeRates(base: RateCurrencyCode) {
    if (!currencies.includes(base)) return Promise.reject(invalidBase());

    const existing = inFlight.get(base);
    if (existing) return existing;

    const pending = load(base).finally(() => inFlight.delete(base));

    inFlight.set(base, pending);
    return pending;
  }

  return { getExchangeRates };
}

export const getExchangeRates = createExchangeRatesService().getExchangeRates;
