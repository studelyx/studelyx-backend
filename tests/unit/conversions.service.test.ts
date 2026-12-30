import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { AuthError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({ currencies: vi.fn(), rates: vi.fn() }));
vi.mock('../../src/config/database.js', () => ({
  prisma: { currency: { findMany: mocks.currencies } },
}));
vi.mock('../../src/modules/exchange-rates/exchange-rates.service.js', () => ({
  getExchangeRates: mocks.rates,
}));

import { previewConversion } from '../../src/modules/conversions/conversions.service.js';

const input = { sourceCurrencyCode: 'USD', targetCurrencyCode: 'COP', amount: '10' };
function rates(rate = '1.250000000000') {
  return {
    baseCurrencyCode: 'USD',
    provider: 'frankfurter',
    rates: [
      {
        quoteCurrencyCode: 'COP',
        rate,
        referenceDate: '2026-12-29',
        fetchedAt: '2026-12-29T12:00:00.000Z',
        expiresAt: '2026-12-29T13:00:00.000Z',
      },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
  mocks.currencies.mockResolvedValue([{ code: 'USD' }, { code: 'COP' }]);
  mocks.rates.mockResolvedValue(rates());
});
afterEach(() => vi.useRealTimers());

describe('Cálculo de conversiones', () => {
  it('normaliza el importe y conserva la fuente y fechas de la tasa', async () => {
    expect(await previewConversion(input)).toEqual({
      sourceCurrencyCode: 'USD',
      targetCurrencyCode: 'COP',
      sourceAmount: '10.00000000',
      convertedAmount: '12.50000000',
      rate: '1.250000000000',
      provider: 'frankfurter',
      referenceDate: '2026-12-29',
      fetchedAt: '2026-12-29T12:00:00.000Z',
      expiresAt: '2026-12-29T13:00:00.000Z',
      rounding: { mode: 'HALF_UP', decimalPlaces: 8 },
    });
    expect(mocks.rates).toHaveBeenCalledExactlyOnceWith('USD');
    expect(mocks.currencies).toHaveBeenCalledWith({
      where: { code: { in: ['USD', 'COP'] }, active: true },
      select: { code: true },
    });
  });

  it.each([
    ['1', '1.000000005000', '1.00000001'],
    ['1', '1.000000004999', '1.00000000'],
    ['0.00000001', '0.500000000000', '0.00000001'],
    ['999999999999.99999999', '1.000000000000', '999999999999.99999999'],
    ['999999999999.99999999', '0.000000000001', '1.00000000'],
    ['999999999999.99999999', '0.999999999999', '999999999998.99999999'],
  ])('calcula %s por %s sin perder precisión', async (amount, rate, expected) => {
    mocks.rates.mockResolvedValue(rates(rate));
    expect((await previewConversion({ ...input, amount })).convertedAmount).toBe(expected);
  });

  it.each([
    '0',
    '0.00000000',
    '-1',
    '+1',
    '01',
    ' 1',
    '1 ',
    '1e2',
    '1,5',
    '.5',
    '1.',
    '0.123456789',
    '1000000000000',
    '',
    1,
    null,
  ])('rechaza el importe inválido %s antes de consultar servicios', async (amount) => {
    await expect(previewConversion({ ...input, amount })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(mocks.currencies).not.toHaveBeenCalled();
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it.each([
    { ...input, sourceCurrencyCode: 'usd' },
    { ...input, targetCurrencyCode: 'EUR' },
    { ...input, targetCurrencyCode: 'USD' },
    { ...input, extra: true },
    {},
    null,
  ])('rechaza monedas, estructuras o campos no permitidos', async (body) => {
    await expect(previewConversion(body)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it.each(['USD', 'COP'])('rechaza la moneda inactiva %s antes de pedir tasas', async (missing) => {
    mocks.currencies.mockResolvedValue(
      ['USD', 'COP'].filter((code) => code !== missing).map((code) => ({ code })),
    );
    await expect(previewConversion(input)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it.each([
    ['999999999999.99999999', '2.000000000000', 'CONVERSION_AMOUNT_OUT_OF_RANGE'],
    ['0.00000001', '0.499999999999', 'CONVERSION_AMOUNT_TOO_SMALL'],
  ])('rechaza un resultado no representable', async (amount, rate, code) => {
    mocks.rates.mockResolvedValue(rates(rate));
    await expect(previewConversion({ ...input, amount })).rejects.toMatchObject({
      status: 422,
      code,
    });
  });

  it('no altera la precisión global de Prisma.Decimal', async () => {
    const precision = Prisma.Decimal.precision;
    await previewConversion(input);
    expect(Prisma.Decimal.precision).toBe(precision);
  });

  it('controla un fallo de PostgreSQL sin mostrar detalles', async () => {
    mocks.currencies.mockRejectedValue(new Error('Detalle privado de PostgreSQL'));
    await expect(previewConversion(input)).rejects.toMatchObject({
      status: 503,
      code: 'CONVERSION_UNAVAILABLE',
      message: 'El cálculo de conversión no está disponible temporalmente.',
    });
  });

  it('conserva el error controlado del servicio de tasas', async () => {
    mocks.rates.mockRejectedValue(new AuthError(503, 'RATES_UNAVAILABLE', 'Tasas no disponibles.'));
    await expect(previewConversion(input)).rejects.toMatchObject({
      status: 503,
      code: 'RATES_UNAVAILABLE',
    });
  });

  it.each(['2026-12-29T12:00:00.000Z', 'fecha inválida'])(
    'no calcula con una tasa vencida o inválida',
    async (expiresAt) => {
      const data = rates();
      data.rates[0].expiresAt = expiresAt;
      mocks.rates.mockResolvedValue(data);
      await expect(previewConversion(input)).rejects.toMatchObject({
        status: 503,
        code: 'RATES_UNAVAILABLE',
      });
    },
  );

  it.each(['0.000000000000', '-1.000000000000', '1.25', '1e2'])(
    'no usa una tasa mal formada %s',
    async (rate) => {
      mocks.rates.mockResolvedValue(rates(rate));
      await expect(previewConversion(input)).rejects.toMatchObject({
        status: 503,
        code: 'RATES_UNAVAILABLE',
      });
    },
  );

  it('rechaza un destino que dejó de estar disponible', async () => {
    mocks.rates.mockResolvedValue({ ...rates(), rates: [] });
    await expect(previewConversion(input)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
