import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import type { ProviderRate } from '../../src/modules/exchange-rates/exchange-rates.provider.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  execute: vi.fn(),
  query: vi.fn(),
  find: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: { $transaction: mocks.transaction },
}));

import { createExchangeRatesService } from '../../src/modules/exchange-rates/exchange-rates.service.js';

const now = new Date('2026-12-29T12:00:00Z');
const unavailable = { status: 503, code: 'RATES_UNAVAILABLE' };

function fresh(): ProviderRate[] {
  return ['ARS', 'COP', 'PEN'].map((quoteCurrencyCode) => ({
    quoteCurrencyCode: quoteCurrencyCode as ProviderRate['quoteCurrencyCode'],
    rate: '1.250000000000',
    referenceDate: new Date('2026-12-29T00:00:00Z'),
    fetchedAt: new Date('2026-12-29T11:30:00Z'),
    expiresAt: new Date('2026-12-29T12:30:00Z'),
  }));
}

function setup() {
  const provider = { fetchRates: vi.fn().mockResolvedValue(fresh()) };

  return {
    provider,
    service: createExchangeRatesService(provider, () => now),
  };
}

beforeEach(() => {
  const tx = {
    $executeRaw: mocks.execute,
    $queryRaw: mocks.query,
    exchangeRate: {
      findMany: mocks.find,
      upsert: mocks.upsert,
    },
  };

  mocks.transaction.mockImplementation(async (callback: (client: typeof tx) => Promise<unknown>) =>
    callback(tx),
  );

  mocks.query.mockImplementation(async (sql: TemplateStringsArray) =>
    sql.join('').includes('"Currency"')
      ? ['ARS', 'COP', 'PEN', 'USD'].map((code) => ({ code }))
      : [],
  );

  mocks.find.mockResolvedValue([]);
  mocks.upsert.mockResolvedValue({});
});

describe('Persistencia de tasas de cambio', () => {
  it('reutiliza la caché sin consultar al proveedor ni escribir', async () => {
    mocks.find.mockResolvedValue(
      fresh().map((row) => ({ ...row, rate: new Prisma.Decimal(row.rate) })),
    );

    const { provider, service } = setup();
    const result = await service.getExchangeRates('USD');

    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      baseCurrencyCode: 'USD',
      provider: 'frankfurter',
    });

    expect(result.rates[0]).toEqual({
      quoteCurrencyCode: 'ARS',
      rate: '1.250000000000',
      referenceDate: '2026-12-29',
      fetchedAt: '2026-12-29T11:30:00.000Z',
      expiresAt: '2026-12-29T12:30:00.000Z',
    });

    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          baseCurrencyCode: 'USD',
          provider: 'frankfurter',
          quoteCurrencyCode: { in: ['ARS', 'COP', 'PEN'] },
        },
      }),
    );
  });

  it('consulta y guarda el conjunto completo en una transacción acotada', async () => {
    const { provider, service } = setup();

    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledWith('USD', ['ARS', 'COP', 'PEN']);
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 15000,
    });

    expect(mocks.upsert).toHaveBeenCalledTimes(3);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          baseCurrencyCode_quoteCurrencyCode_provider: {
            baseCurrencyCode: 'USD',
            quoteCurrencyCode: 'COP',
            provider: 'frankfurter',
          },
        },
        create: {
          baseCurrencyCode: 'USD',
          provider: 'frankfurter',
          ...fresh()[1],
        },
        update: {
          rate: fresh()[1].rate,
          referenceDate: fresh()[1].referenceDate,
          fetchedAt: fresh()[1].fetchedAt,
          expiresAt: fresh()[1].expiresAt,
        },
      }),
    );

    expect(mocks.execute.mock.calls[0][0].join('')).toContain('lock_timeout');
    expect(mocks.query.mock.calls[0][0].join('')).toContain('pg_advisory_xact_lock');
    expect(mocks.query.mock.calls[1][0].join('')).toContain('FOR SHARE');
  });

  it.each([
    ['vencida', { expiresAt: now }],
    ['fecha futura', { referenceDate: new Date('2026-12-30T00:00:00Z') }],
    ['fecha antigua', { referenceDate: new Date('2026-12-21T00:00:00Z') }],
    ['fecha no normalizada', { referenceDate: new Date('2026-12-29T01:00:00Z') }],
    ['consulta futura', { fetchedAt: new Date('2026-12-29T12:01:00Z') }],
    ['vigencia excesiva', { expiresAt: new Date('2026-12-29T14:00:00Z') }],
    ['tasa cero', { rate: '0.000000000000' }],
    ['decimales excesivos', { rate: '1.1234567890123' }],
  ])('actualiza una caché %s', async (_label, change) => {
    mocks.find.mockResolvedValue(fresh().map((row) => ({ ...row, ...change })));

    const { service, provider } = setup();
    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it('actualiza una caché incompleta', async () => {
    mocks.find.mockResolvedValue(fresh().slice(0, 2));

    const { service, provider } = setup();
    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it('no escribe datos incompletos devueltos por el proveedor', async () => {
    const { service, provider } = setup();
    provider.fetchRates.mockResolvedValue(fresh().slice(0, 2));

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('no acepta destinos duplicados aunque el número de tasas coincida', async () => {
    const { service, provider } = setup();
    const rows = fresh();

    provider.fetchRates.mockResolvedValue([rows[0], rows[0], rows[2]]);

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('devuelve vacío sin consultar tasas si solo está activa la base', async () => {
    mocks.query.mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join('').includes('"Currency"') ? [{ code: 'USD' }] : [],
    );

    const { service, provider } = setup();

    expect(await service.getExchangeRates('USD')).toEqual({
      baseCurrencyCode: 'USD',
      provider: 'frankfurter',
      rates: [],
    });

    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('rechaza una base inactiva', async () => {
    mocks.query.mockResolvedValue([]);

    const { service, provider } = setup();

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });

    expect(provider.fetchRates).not.toHaveBeenCalled();
  });

  it('excluye las monedas inactivas de la consulta y del resultado', async () => {
    mocks.query.mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join('').includes('"Currency"') ? [{ code: 'COP' }, { code: 'USD' }] : [],
    );

    const { service, provider } = setup();
    provider.fetchRates.mockResolvedValue([fresh()[1]]);

    const result = await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledWith('USD', ['COP']);
    expect(result.rates.map((row) => row.quoteCurrencyCode)).toEqual(['COP']);
  });

  it('no sirve tasas vencidas cuando el proveedor falla', async () => {
    mocks.find.mockResolvedValue(fresh().map((row) => ({ ...row, expiresAt: now })));

    const { service, provider } = setup();
    provider.fetchRates.mockRejectedValue(new Error('Detalle privado'));

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject({
      ...unavailable,
      message: 'Las tasas de cambio no están disponibles temporalmente.',
    });

    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each(['transaction', 'find', 'upsert', 'execute', 'query'] as const)(
    'controla fallos de %s',
    async (method) => {
      const { service } = setup();

      mocks[method].mockRejectedValue(new Error('Detalle privado de PostgreSQL'));

      await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    },
  );

  it('comparte las solicitudes simultáneas de una misma base', async () => {
    const { service, provider } = setup();

    const [a, b] = await Promise.all([
      service.getExchangeRates('USD'),
      service.getExchangeRates('USD'),
    ]);

    expect(a).toEqual(b);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it('permite volver a intentar después de un fallo', async () => {
    const { service, provider } = setup();

    provider.fetchRates.mockRejectedValueOnce(new Error('Fallo temporal'));

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    await expect(service.getExchangeRates('USD')).resolves.toMatchObject({
      baseCurrencyCode: 'USD',
    });

    expect(provider.fetchRates).toHaveBeenCalledTimes(2);
  });

  it('mantiene independientes las solicitudes de bases diferentes', async () => {
    const { service, provider } = setup();

    provider.fetchRates.mockImplementation(
      async (_base, quotes: ProviderRate['quoteCurrencyCode'][]) =>
        quotes.map((quoteCurrencyCode) => ({ ...fresh()[0], quoteCurrencyCode })),
    );

    const [usd, pen] = await Promise.all([
      service.getExchangeRates('USD'),
      service.getExchangeRates('PEN'),
    ]);

    expect(usd.baseCurrencyCode).toBe('USD');
    expect(pen.baseCurrencyCode).toBe('PEN');
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(provider.fetchRates).toHaveBeenCalledTimes(2);

    const keys = mocks.query.mock.calls
      .filter((call) => call[0].join('').includes('pg_advisory_xact_lock'))
      .map((call) => call[1]);

    expect(new Set(keys).size).toBe(2);
  });

  it('rechaza tasas que vencen durante la escritura', async () => {
    const { provider } = setup();
    let time = now;

    const service = createExchangeRatesService(provider, () => time);

    mocks.upsert.mockImplementation(async () => {
      time = new Date('2026-12-29T12:30:00Z');
      return {};
    });

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
  });
});
