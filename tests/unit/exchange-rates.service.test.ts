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
const unavailable = {
  status: 503,
  code: 'RATES_UNAVAILABLE',
  message: 'Las tasas de cambio no están disponibles temporalmente.',
};
const completed = vi.fn();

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

  mocks.transaction.mockImplementation(
    async (callback: (client: typeof tx) => Promise<unknown>) => {
      const result = await callback(tx);
      completed();
      return result;
    },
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
      maxWait: 2000,
      timeout: 13000,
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

    expect(mocks.execute.mock.calls[0][0].join('')).toMatch(
      /SET LOCAL lock_timeout\s*=\s*'6000ms'/i,
    );
    expect(mocks.query.mock.calls[0][0].join('')).toContain('pg_advisory_xact_lock');
    const [sql, codes] = mocks.query.mock.calls[1];
    const catalog = sql.join('?').replace(/\s+/g, ' ');

    expect(catalog).toMatch(/FROM "Currency" WHERE "active"\s*=\s*true AND "code" IN \(\?\)/i);
    expect(catalog).toMatch(/ORDER BY "code" FOR SHARE/i);
    expect([...codes.values].sort()).toEqual(['ARS', 'COP', 'PEN', 'USD']);
  });

  it('renueva los tres pares si solo uno está vencido', async () => {
    const cached = fresh().map((row) => ({
      ...row,
      rate: '1.000000000000',
      fetchedAt: new Date('2026-12-29T11:10:00Z'),
      expiresAt: new Date('2026-12-29T12:10:00Z'),
    }));
    cached[1]!.expiresAt = now;
    mocks.find.mockResolvedValue(cached);
    const { service, provider } = setup();

    const result = await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledExactlyOnceWith('USD', ['ARS', 'COP', 'PEN']);
    expect(mocks.upsert.mock.calls.map(([data]) => data.create)).toEqual(
      fresh().map((row) => ({ baseCurrencyCode: 'USD', provider: 'frankfurter', ...row })),
    );
    expect(result.rates.map((row) => row.rate)).toEqual(fresh().map((row) => row.rate));
  });

  it('reutiliza distintas referencias y expiraciones de la misma consulta', async () => {
    const cached = fresh().reverse();
    cached[0]!.referenceDate = new Date('2026-12-28T00:00:00Z');
    cached[0]!.expiresAt = new Date('2026-12-29T12:20:00Z');
    mocks.find.mockResolvedValue(cached);
    const { service, provider } = setup();

    const result = await service.getExchangeRates('USD');

    expect(result.rates.map((row) => row.quoteCurrencyCode)).toEqual(['ARS', 'COP', 'PEN']);
    expect(result.rates[2]).toMatchObject({
      referenceDate: '2026-12-28',
      expiresAt: '2026-12-29T12:20:00.000Z',
    });
    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('renueva si la vigencia supera el octavo día UTC aunque no supere una hora', async () => {
    const time = new Date('2026-12-29T23:45:00Z');
    const cached = fresh().map((row) => ({
      ...row,
      fetchedAt: new Date('2026-12-29T23:30:00Z'),
      expiresAt: new Date('2026-12-30T00:30:00Z'),
    }));
    cached[1]!.referenceDate = new Date('2026-12-22T00:00:00Z');
    mocks.find.mockResolvedValue(cached);
    const provider = {
      fetchRates: vi.fn().mockResolvedValue(
        fresh().map((row) => ({
          ...row,
          fetchedAt: time,
          expiresAt: new Date('2026-12-30T00:45:00Z'),
        })),
      ),
    };

    const result = await createExchangeRatesService(provider, () => time).getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
    expect(result.rates[1]?.referenceDate).toBe('2026-12-29');
  });

  it.each([
    ['futura', new Date('2026-12-29T00:11:00Z')],
    ['anterior a la referencia', new Date('2026-12-28T23:59:00Z')],
  ] as const)('renueva una caché con consulta %s', async (_label, fetchedAt) => {
    const time = new Date('2026-12-29T00:10:00Z');
    const expiresAt = new Date('2026-12-29T00:45:00Z');
    const { provider } = setup();
    const service = createExchangeRatesService(provider, () => time);
    mocks.find.mockResolvedValue(fresh().map((row) => ({ ...row, fetchedAt, expiresAt })));
    provider.fetchRates.mockResolvedValue(
      fresh().map((row) => ({ ...row, fetchedAt: time, expiresAt })),
    );

    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['vencida', { expiresAt: now }],
    ['fecha futura', { referenceDate: new Date('2026-12-30T00:00:00Z') }],
    ['fecha antigua', { referenceDate: new Date('2026-12-21T00:00:00Z') }],
    ['fecha no normalizada', { referenceDate: new Date('2026-12-29T01:00:00Z') }],
    ['vigencia excesiva', { expiresAt: new Date('2026-12-29T14:00:00Z') }],
    ['destino duplicado', { quoteCurrencyCode: 'ARS' }],
    ['destino desconocido', { quoteCurrencyCode: 'XYZ' }],
    ['obtención distinta', { fetchedAt: new Date('2026-12-29T11:20:00Z') }],
    ['referencia inválida', { referenceDate: new Date(NaN) }],
    ['obtención inválida', { fetchedAt: new Date(NaN) }],
    ['expiración inválida', { expiresAt: new Date(NaN) }],
    ['tasa negativa', { rate: '-1' }],
    ['tasa infinita', { rate: 'Infinity' }],
    ['tasa NaN', { rate: 'NaN' }],
    ['tasa fuera de rango', { rate: '1000000000000' }],
    ['tasa cero', { rate: '0.000000000000' }],
    ['decimales excesivos', { rate: '1.1234567890123' }],
  ])('actualiza una caché %s', async (_label, change) => {
    const cached = fresh().map((row, index) => ({
      ...row,
      fetchedAt: new Date('2026-12-29T11:15:00Z'),
      expiresAt: new Date('2026-12-29T12:15:00Z'),
      ...(index === 1 ? change : {}),
    }));
    mocks.find.mockResolvedValue(cached);

    const { service, provider } = setup();
    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
  });

  it('actualiza una caché incompleta', async () => {
    mocks.find.mockResolvedValue(fresh().slice(0, 2));

    const { service, provider } = setup();
    await service.getExchangeRates('USD');

    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['tasa vencida', { expiresAt: now }],
    ['obtención distinta', { fetchedAt: new Date('2026-12-29T11:45:00Z') }],
    ['tasa infinita', { rate: 'Infinity' }],
    ['tasa NaN', { rate: 'NaN' }],
    ['tasa negativa', { rate: '-1' }],
    ['tasa cero', { rate: '0' }],
    ['destino inesperado', { quoteCurrencyCode: 'USD' }],
    ['precisión excesiva', { rate: '1.1234567890123' }],
  ])('rechaza datos nuevos antes de escribir: %s', async (_label, change) => {
    const { service, provider } = setup();
    provider.fetchRates.mockResolvedValue(
      fresh().map((row, index) => (index === 1 ? { ...row, ...change } : row)),
    );

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).not.toHaveBeenCalled();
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

    const { provider } = setup();
    const clock = vi.fn(() => now);
    const service = createExchangeRatesService(provider, clock);

    expect(await service.getExchangeRates('USD')).toEqual({
      baseCurrencyCode: 'USD',
      provider: 'frankfurter',
      rates: [],
    });

    expect(clock).not.toHaveBeenCalled();
    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('rechaza una base inactiva', async () => {
    mocks.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ code: 'COP' }]);

    const { service, provider } = setup();

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });

    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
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

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(provider.fetchRates).toHaveBeenCalledTimes(1);

    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each([2, 3])('interrumpe la persistencia al fallar la escritura %i', async (position) => {
    const { service } = setup();
    for (let i = 1; i < position; i++) mocks.upsert.mockResolvedValueOnce({});
    mocks.upsert.mockRejectedValueOnce(new Error('Detalle privado de escritura'));

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(mocks.upsert).toHaveBeenCalledTimes(position);
    expect(completed).not.toHaveBeenCalled();
  });

  it('controla el fallo del catálogo después de obtener el bloqueo', async () => {
    const { service, provider } = setup();
    mocks.query.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('Detalle privado'));

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.find).not.toHaveBeenCalled();
    expect(provider.fetchRates).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each(['transaction', 'find', 'upsert', 'execute', 'query'] as const)(
    'controla fallos de %s',
    async (method) => {
      const { service, provider } = setup();

      mocks[method].mockRejectedValue(new Error('Detalle privado de PostgreSQL'));

      await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
      if (method === 'transaction') {
        expect(mocks.execute).not.toHaveBeenCalled();
        expect(mocks.query).not.toHaveBeenCalled();
        expect(mocks.find).not.toHaveBeenCalled();
        expect(provider.fetchRates).not.toHaveBeenCalled();
        expect(mocks.upsert).not.toHaveBeenCalled();
      }
    },
  );

  it('comparte las solicitudes simultáneas de una misma base', async () => {
    const { service, provider } = setup();
    let release!: (rows: ProviderRate[]) => void;
    const pending = new Promise<ProviderRate[]>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    provider.fetchRates.mockImplementationOnce(() => {
      started();
      return pending;
    });

    const first = service.getExchangeRates('USD');
    await ready;
    const second = service.getExchangeRates('USD');
    const third = service.getExchangeRates('USD');
    release(fresh());
    const [a, b, c] = await Promise.all([first, second, third]);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(a).toEqual(b);
    expect(a).toEqual(c);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it('vuelve a leer la caché tras finalizar la operación compartida', async () => {
    const { service, provider } = setup();
    const first = await service.getExchangeRates('USD');
    mocks.find.mockResolvedValue(fresh());

    expect(await service.getExchangeRates('USD')).toEqual(first);
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.find).toHaveBeenCalledTimes(2);
    expect(provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
  });

  it('mantiene operaciones independientes en dos instancias', async () => {
    const a = setup();
    const b = setup();

    await Promise.all([a.service.getExchangeRates('USD'), b.service.getExchangeRates('USD')]);

    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(a.provider.fetchRates).toHaveBeenCalledTimes(1);
    expect(b.provider.fetchRates).toHaveBeenCalledTimes(1);
  });

  it('permite volver a intentar después de un fallo', async () => {
    const { service, provider } = setup();

    provider.fetchRates.mockRejectedValueOnce(new Error('Fallo temporal'));

    const first = service.getExchangeRates('USD');
    const second = service.getExchangeRates('USD');
    await Promise.all([
      expect(first).rejects.toMatchObject(unavailable),
      expect(second).rejects.toMatchObject(unavailable),
    ]);
    expect(second).toBe(first);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).not.toHaveBeenCalled();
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

  it.each([
    ['USD', 1],
    ['COP', 2],
    ['PEN', 3],
    ['ARS', 4],
  ] as const)('conserva el bloqueo histórico de %s', async (base, key) => {
    const { service, provider } = setup();
    provider.fetchRates.mockImplementation(
      async (_base, quotes: ProviderRate['quoteCurrencyCode'][]) =>
        quotes.map((quoteCurrencyCode) => ({ ...fresh()[0], quoteCurrencyCode })),
    );

    await service.getExchangeRates(base);

    const [sql, value] = mocks.query.mock.calls[0];
    expect(sql.join('?').replace(/\s+/g, '')).toContain(
      'pg_advisory_xact_lock(1937012068,?::integer)',
    );
    expect(value).toBe(key);
  });

  it.each([
    ['vence al confirmar', new Date('2026-12-29T12:30:00Z')],
    ['reloj final inválido', new Date(NaN)],
  ] as const)('rechaza la entrega tras completar el callback: %s', async (_label, finalTime) => {
    const { provider } = setup();
    let time = now;
    completed.mockImplementationOnce(() => {
      time = finalTime;
    });
    const service = createExchangeRatesService(provider, () => time);

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
    expect(completed).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
  });

  it('consulta una sola vez el reloj tras completar el callback', async () => {
    const { provider } = setup();
    const clock = vi.fn(() => now);
    completed.mockImplementationOnce(() => clock.mockClear());

    await createExchangeRatesService(provider, clock).getExchangeRates('USD');

    expect(completed).toHaveBeenCalledTimes(1);
    expect(clock).toHaveBeenCalledTimes(1);
  });

  it('rechaza una expiración ilegible en el resultado de la transacción', async () => {
    const { service } = setup();
    mocks.transaction.mockResolvedValueOnce({ rates: [{ expiresAt: 'inválida' }] });

    await expect(service.getExchangeRates('USD')).rejects.toMatchObject(unavailable);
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
    expect(mocks.upsert).toHaveBeenCalledTimes(3);
    expect(completed).not.toHaveBeenCalled();
  });
});
