import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrankfurterClient } from '../../src/modules/exchange-rates/exchange-rates.provider.js';

const now = new Date('2026-12-29T12:00:00.000Z');
const row = { base: 'USD', quote: 'COP', date: '2026-12-29', rate: 1.25 };
const failure = { status: 503, code: 'RATES_UNAVAILABLE' };

function setup(body: string = JSON.stringify([row]), options: ResponseInit = {}) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      new Response(body, { headers: { 'Content-Type': 'application/json' }, ...options }),
    );

  return { fetch, client: createFrankfurterClient({ fetch, now: () => now }) };
}

afterEach(() => vi.useRealTimers());

describe('Proveedor de tasas Frankfurter', () => {
  it('usa URL fija, parámetros ordenados y evita redirecciones', async () => {
    const { fetch, client } = setup(JSON.stringify([row, { ...row, quote: 'ARS' }]));
    const result = await client.fetchRates('USD', ['COP', 'ARS']);
    const [url, options] = fetch.mock.calls[0]!;

    expect(String(url)).toBe('https://api.frankfurter.dev/v2/rates?base=USD&quotes=ARS%2CCOP');
    expect(options).toMatchObject({
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });

    expect(result.map((item) => item.quoteCurrencyCode)).toEqual(['ARS', 'COP']);
    expect(result[1]).toEqual({
      quoteCurrencyCode: 'COP',
      rate: '1.250000000000',
      referenceDate: new Date('2026-12-29T00:00:00Z'),
      fetchedAt: now,
      expiresAt: new Date('2026-12-29T13:00:00Z'),
    });
  });

  it('devuelve vacío sin consultar al proveedor si no hay destinos', async () => {
    const { client, fetch } = setup();

    expect(await client.fetchRates('USD', [])).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['0.123456789012499999', '0.123456789012'],
    ['0.123456789012500001', '0.123456789013'],
    ['1e-8', '0.000000010000'],
    ['999999999999.999999999999', '999999999999.999999999999'],
  ])('conserva el número JSON %s antes de redondear', async (rawRate, expected) => {
    const { client } = setup(
      `[{"base":"USD","quote":"COP","date":"2026-12-29","rate":${rawRate}}]`,
    );

    expect((await client.fetchRates('USD', ['COP']))[0]?.rate).toBe(expected);
  });

  it('conserva fechas distintas por moneda', async () => {
    const { client } = setup(JSON.stringify([row, { ...row, quote: 'PEN', date: '2026-12-28' }]));
    const result = await client.fetchRates('USD', ['COP', 'PEN']);

    expect(result.map((item) => item.referenceDate.toISOString().slice(0, 10))).toEqual([
      '2026-12-29',
      '2026-12-28',
    ]);
  });

  it('acepta siete días de antigüedad y limita la caché al siguiente día UTC', async () => {
    const { fetch } = setup(JSON.stringify([{ ...row, date: '2026-12-22' }]));
    const client = createFrankfurterClient({
      fetch,
      now: () => new Date('2026-12-29T23:30:00Z'),
    });

    expect((await client.fetchRates('USD', ['COP']))[0]?.expiresAt.toISOString()).toBe(
      '2026-12-30T00:00:00.000Z',
    );
  });

  it.each([
    ['base incorrecta', [{ ...row, base: 'PEN' }]],
    ['destino incorrecto', [{ ...row, quote: 'ARS' }]],
    ['destino desconocido', [{ ...row, quote: 'XYZ' }]],
    ['fecha futura', [{ ...row, date: '2026-12-30' }]],
    ['fecha antigua', [{ ...row, date: '2026-12-21' }]],
    ['fecha inexistente', [{ ...row, date: '2026-02-30' }]],
    ['fecha sin formato ISO', [{ ...row, date: '29/12/2026' }]],
    ['tasa cero', [{ ...row, rate: 0 }]],
    ['tasa negativa', [{ ...row, rate: -1 }]],
    ['tasa como texto', [{ ...row, rate: '1.25' }]],
    ['tasa nula', [{ ...row, rate: null }]],
    ['tasa fuera de rango', [{ ...row, rate: 1e12 }]],
    ['tasa que redondea a cero', [{ ...row, rate: 1e-14 }]],
    ['conjunto vacío', []],
    ['destinos duplicados', [row, row]],
    ['objeto en lugar de lista', { rates: [row] }],
  ])('rechaza %s', async (_label, body) => {
    const { client } = setup(JSON.stringify(body));

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each(['1000000000000', '999999999999.9999999999995', '1e999', '0.0000000000004'])(
    'rechaza extremos numéricos %s',
    async (rate) => {
      const { client } = setup(`[{"base":"USD","quote":"COP","date":"2026-12-29","rate":${rate}}]`);

      await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
    },
  );

  it('rechaza un conjunto parcial', async () => {
    const { client } = setup();

    await expect(client.fetchRates('USD', ['COP', 'PEN'])).rejects.toMatchObject(failure);
  });

  it.each([429, 500, 503])('controla HTTP %s del proveedor', async (status) => {
    const { client } = setup('detalle privado', { status });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each([
    ['JSON inválido', '['],
    ['cuerpo demasiado grande', ' '.repeat(65537)],
  ])('rechaza %s', async (_label, body) => {
    const { client } = setup(body);

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('rechaza un tipo de contenido diferente de JSON', async () => {
    const { client } = setup(JSON.stringify([row]), {
      headers: { 'Content-Type': 'text/html' },
    });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('controla fallos de red sin propagar detalles privados', async () => {
    const { client, fetch } = setup();
    fetch.mockRejectedValue(new Error('Detalle privado de conexión'));

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject({
      ...failure,
      message: 'Las tasas de cambio no están disponibles temporalmente.',
    });
  });

  it('cancela la solicitud después de cinco segundos', async () => {
    vi.useFakeTimers();

    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('abortado')), {
            once: true,
          });
        }),
    );

    const client = createFrankfurterClient({ fetch, now: () => now });
    const assertion = expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);

    await vi.advanceTimersByTimeAsync(5000);
    await assertion;

    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it.each([
    ['USD', 'USD'],
    ['COP', 'COP'],
  ] as const)('rechaza destinos incorrectos %s/%s antes de consultar', async (_label, quote) => {
    const { client, fetch } = setup();

    await expect(
      client.fetchRates('USD', quote === 'USD' ? ['USD'] : ['COP', 'COP']),
    ).rejects.toMatchObject(failure);

    expect(fetch).not.toHaveBeenCalled();
  });
});
