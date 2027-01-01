import { z } from 'zod';
import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrencyCode,
} from '../../config/supported-currencies.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AuthError } from '../auth/auth.errors.js';

const MAX_RATE_QUOTES = SUPPORTED_CURRENCIES.length - 1;

export type RateCurrencyCode = SupportedCurrencyCode;

export type ProviderRate = {
  quoteCurrencyCode: RateCurrencyCode;
  rate: string;
  referenceDate: Date;
  fetchedAt: Date;
  expiresAt: Date;
};

const responseSchema = z
  .array(
    z.object({
      base: z.enum(SUPPORTED_CURRENCIES),
      quote: z.enum(SUPPORTED_CURRENCIES),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      rate: z
        .string()
        .max(64)
        .regex(/^(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/),
    }),
  )
  .max(MAX_RATE_QUOTES);

function unavailable(): AuthError {
  return new AuthError(
    503,
    'RATES_UNAVAILABLE',
    'Las tasas de cambio no están disponibles temporalmente.',
  );
}

// Conserva el número publicado en JSON antes de convertirlo a un Number de JS.
function parseResponse(text: string): unknown {
  return JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
    if (key !== 'rate') return value;
    if (typeof value !== 'number' || !context?.source) throw unavailable();
    return context.source;
  });
}

async function readResponse(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (response.status !== 200 || contentType !== 'application/json' || !response.body)
    throw unavailable();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      size += value.byteLength;
      if (size > 65536) throw unavailable();

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export function createFrankfurterClient(
  dependencies: { fetch?: typeof globalThis.fetch; now?: () => Date } = {},
) {
  const fetchResponse = dependencies.fetch ?? globalThis.fetch;
  const now = dependencies.now ?? (() => new Date());

  return {
    async fetchRates(
      base: RateCurrencyCode,
      quotes: readonly RateCurrencyCode[],
    ): Promise<ProviderRate[]> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const controller = new AbortController();

      try {
        if (
          !SUPPORTED_CURRENCIES.includes(base) ||
          quotes.length > MAX_RATE_QUOTES ||
          new Set(quotes).size !== quotes.length ||
          quotes.some((quote) => !SUPPORTED_CURRENCIES.includes(quote) || quote === base)
        )
          throw unavailable();

        if (quotes.length === 0) return [];

        const url = new URL('https://api.frankfurter.dev/v2/rates');
        url.searchParams.set('base', base);
        url.searchParams.set('quotes', [...quotes].sort().join(','));

        timer = setTimeout(() => controller.abort(), 5000);

        const response = await fetchResponse(url, {
          headers: { Accept: 'application/json' },
          redirect: 'error',
          signal: controller.signal,
        });

        const rows = responseSchema.parse(parseResponse(await readResponse(response)));

        if (
          rows.length !== quotes.length ||
          new Set(rows.map((row) => row.quote)).size !== rows.length
        )
          throw unavailable();

        const fetchedAt = new Date(now().getTime());
        const utcDay = Date.UTC(
          fetchedAt.getUTCFullYear(),
          fetchedAt.getUTCMonth(),
          fetchedAt.getUTCDate(),
        );

        if (!Number.isFinite(utcDay)) throw unavailable();

        const day = 86400000;

        return rows
          .map((row): ProviderRate => {
            if (row.base !== base || !quotes.includes(row.quote)) throw unavailable();

            const referenceDate = new Date(`${row.date}T00:00:00.000Z`);
            const referenceTime = referenceDate.getTime();

            if (
              !Number.isFinite(referenceTime) ||
              referenceDate.toISOString().slice(0, 10) !== row.date ||
              referenceTime > utcDay ||
              referenceTime < utcDay - 7 * day
            )
              throw unavailable();

            const decimal = new Prisma.Decimal(row.rate);

            if (!decimal.isFinite() || decimal.lte(0) || decimal.gte('1000000000000'))
              throw unavailable();

            const rate = decimal.toFixed(12, Prisma.Decimal.ROUND_HALF_UP);
            const rounded = new Prisma.Decimal(rate);

            if (rounded.lte(0) || rounded.gte('1000000000000')) throw unavailable();

            return {
              quoteCurrencyCode: row.quote,
              rate,
              referenceDate,
              fetchedAt,
              expiresAt: new Date(Math.min(fetchedAt.getTime() + 3600000, referenceTime + 8 * day)),
            };
          })
          .sort((a, b) => a.quoteCurrencyCode.localeCompare(b.quoteCurrencyCode));
      } catch {
        controller.abort();
        throw unavailable();
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}
