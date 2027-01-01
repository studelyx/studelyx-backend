import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrankfurterClient } from '../../src/modules/exchange-rates/exchange-rates.provider.js';

const now = new Date('2026-12-29T12:00:00.000Z');
const row = { base: 'USD', quote: 'COP', date: '2026-12-29', rate: 1.25 };
const failure = { status: 503, code: 'RATES_UNAVAILABLE' };

function setup(
  body: ConstructorParameters<typeof Response>[0] = JSON.stringify([row]),
  options: ResponseInit = {},
) {
  const response = new Response(body, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);

  return { fetch, response, client: createFrankfurterClient({ fetch, now: () => now }) };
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
    ['1e-12', '0.000000000001'],
    ['5E-13', '0.000000000001'],
    ['9.99e-13', '0.000000000001'],
    ['1.' + '0'.repeat(62), '1.000000000000'],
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

  it('acepta el día bisiesto y rechaza el 30 de febrero dentro de la ventana', async () => {
    const clock = () => new Date('2024-03-01T00:00:00.000Z');
    const clientFor = (date: string) =>
      createFrankfurterClient({
        fetch: setup(JSON.stringify([{ ...row, date }])).fetch,
        now: clock,
      });

    await expect(clientFor('2024-02-29').fetchRates('USD', ['COP'])).resolves.toHaveLength(1);
    await expect(clientFor('2024-02-30').fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('rechaza un reloj inválido', async () => {
    const { fetch } = setup();
    const client = createFrankfurterClient({ fetch, now: () => new Date(NaN) });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each([
    ['base incorrecta', [{ ...row, base: 'PEN' }]],
    ['destino incorrecto', [{ ...row, quote: 'ARS' }]],
    ['destino desconocido', [{ ...row, quote: 'XYZ' }]],
    ['fecha futura', [{ ...row, date: '2026-12-30' }]],
    ['fecha antigua', [{ ...row, date: '2026-12-21' }]],
    ['fecha sin formato ISO', [{ ...row, date: '29/12/2026' }]],
    ['tasa cero', [{ ...row, rate: 0 }]],
    ['tasa negativa', [{ ...row, rate: -1 }]],
    ['tasa como texto', [{ ...row, rate: '1.25' }]],
    ['tasa nula', [{ ...row, rate: null }]],
    ['conjunto vacío', []],
    ['objeto en lugar de lista', { rates: [row] }],
  ])('rechaza %s', async (_label, body) => {
    const { client } = setup(JSON.stringify(body));

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each([
    '1000000000000',
    '999999999999.9999999999995',
    '1e999',
    '1e-999',
    '0.000000000000499999',
    '1.' + '0'.repeat(63),
    '1e+',
  ])('rechaza extremos numéricos %s', async (rate) => {
    const { client } = setup(`[{"base":"USD","quote":"COP","date":"2026-12-29","rate":${rate}}]`);

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('rechaza destinos repetidos aunque coincida la cantidad solicitada', async () => {
    const { client } = setup(JSON.stringify([row, row]));

    await expect(client.fetchRates('USD', ['COP', 'PEN'])).rejects.toMatchObject(failure);
  });

  it('rechaza un conjunto parcial', async () => {
    const { client } = setup();

    await expect(client.fetchRates('USD', ['COP', 'PEN'])).rejects.toMatchObject(failure);
  });

  it.each([201, 202, 206, 302, 429, 500, 503])('rechaza HTTP %s con JSON', async (status) => {
    const { client, fetch, response } = setup(undefined, { status });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
    expect(response.bodyUsed).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it.each([200, 204])('rechaza HTTP %s sin cuerpo', async (status) => {
    const { client } = setup(null, { status });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each(['', '['])('rechaza JSON vacío o truncado (%j)', async (body) => {
    const { client } = setup(body);

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('rechaza JSON válido sin Content-Type', async () => {
    const { client, response } = setup(Buffer.from(JSON.stringify([row])), { headers: {} });

    expect(response.headers.has('content-type')).toBe(false);
    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it.each([65536, 65537])('procesa %i bytes acumulados con UTF-8 fragmentado', async (size) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const json = Buffer.from(JSON.stringify([{ ...row, note: '€' }]));
    const bytes = Buffer.concat([json, Buffer.alloc(size - json.length, 32)]);
    const cut = bytes.indexOf('€') + 1;
    expect(bytes.byteLength).toBe(size);
    expect(bytes.toString('utf8').length).toBeLessThan(size);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, cut));
        controller.enqueue(bytes.subarray(cut, 65536));
        if (size > 65536) controller.enqueue(bytes.subarray(65536));
        controller.close();
      },
    });
    const { client, fetch } = setup(body, {
      headers: { 'Content-Type': 'Application/JSON; charset=utf-8' },
    });

    const result = client.fetchRates('USD', ['COP']);
    if (size === 65536) {
      const rates = await result;
      expect(rates).toHaveLength(1);
      expect(rates[0]).toMatchObject({ quoteCurrencyCode: 'COP', rate: '1.250000000000' });
    } else {
      await expect(result).rejects.toMatchObject(failure);
    }
    expect(body.locked).toBe(false);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(size > 65536);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rechaza UTF-8 inválido incluso en un campo adicional', async () => {
    const bytes = Buffer.from(JSON.stringify([{ ...row, note: '~' }]));
    bytes[bytes.indexOf('~')] = 0xff;
    const { client } = setup(bytes);

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
  });

  it('libera el lector si falla la lectura antes del cierre', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from(JSON.stringify([row])));
      },
      pull(controller) {
        controller.error(new Error('detalle privado'));
      },
    });
    const { client, fetch } = setup(body);

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject({
      ...failure,
      message: 'Las tasas de cambio no están disponibles temporalmente.',
    });
    expect(body.locked).toBe(false);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('rechaza un tipo de contenido diferente de JSON', async () => {
    const { client, response } = setup(JSON.stringify([row]), {
      headers: { 'Content-Type': 'text/html' },
    });

    await expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
    expect(response.bodyUsed).toBe(false);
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

  it('mantiene el plazo de cinco segundos al recibir cabeceras y datos', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const pull = vi.fn<() => void>();
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          stream = controller;
        },
        pull,
      },
      { highWaterMark: 0 },
    );
    const { client, fetch, response } = setup(body);
    fetch.mockImplementationOnce((_url, options) => {
      const signal = options!.signal!;
      signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
      return new Promise<Response>((resolve) => setTimeout(() => resolve(response), 2000));
    });

    const assertion = expect(client.fetchRates('USD', ['COP'])).rejects.toMatchObject(failure);
    const signal = fetch.mock.calls[0]![1]!.signal!;

    await vi.advanceTimersByTimeAsync(2000);
    expect(pull).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(true);

    await vi.advanceTimersByTimeAsync(1500);
    stream.enqueue(Buffer.from(JSON.stringify([row])));
    await vi.advanceTimersByTimeAsync(1499);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(body.locked).toBe(true);
    expect(signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    await assertion;
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rechaza un destino desconocido antes de consultar', async () => {
    const { client, fetch } = setup();

    // @ts-expect-error Simula una entrada externa al tipo permitido.
    await expect(client.fetchRates('USD', ['XYZ'])).rejects.toMatchObject(failure);
    expect(fetch).not.toHaveBeenCalled();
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
