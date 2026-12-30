import { prisma } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AuthError, RequestValidationError, parseRequestBody } from '../auth/auth.errors.js';
import { getExchangeRates } from '../exchange-rates/exchange-rates.service.js';
import { conversionSchema } from './conversions.schemas.js';

// Constructor independiente: no modifica la precisión global usada por otros módulos.
const Decimal = Prisma.Decimal.clone({ precision: 50, rounding: Prisma.Decimal.ROUND_HALF_UP });
const maximumAmount = '999999999999.99999999';

export async function previewConversion(input: unknown) {
  const data = parseRequestBody(conversionSchema, input);

  try {
    const active = await prisma.currency.findMany({
      where: { code: { in: [data.sourceCurrencyCode, data.targetCurrencyCode] }, active: true },
      select: { code: true },
    });
    const details = (['sourceCurrencyCode', 'targetCurrencyCode'] as const)
      .filter((field) => !active.some((currency) => currency.code === data[field]))
      .map((field) => ({ field, message: 'La moneda seleccionada no está activa.' }));
    if (details.length) throw new RequestValidationError(details);

    const rates = await getExchangeRates(data.sourceCurrencyCode);
    const rate = rates.rates.find((item) => item.quoteCurrencyCode === data.targetCurrencyCode);
    if (!rate)
      throw new RequestValidationError([
        { field: 'targetCurrencyCode', message: 'La moneda de destino ya no está disponible.' },
      ]);

    const now = Date.now();
    const expires = Date.parse(rate.expiresAt);
    if (
      rates.baseCurrencyCode !== data.sourceCurrencyCode ||
      rates.provider !== 'frankfurter' ||
      !Number.isFinite(expires) ||
      expires <= now ||
      !/^(0|[1-9]\d{0,11})\.\d{12}$/.test(rate.rate) ||
      new Decimal(rate.rate).lte(0)
    ) {
      throw new AuthError(
        503,
        'RATES_UNAVAILABLE',
        'Las tasas de cambio no están disponibles temporalmente.',
      );
    }

    const sourceAmount = new Decimal(data.amount);
    const result = sourceAmount.mul(rate.rate).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    if (result.gt(maximumAmount))
      throw new AuthError(
        422,
        'CONVERSION_AMOUNT_OUT_OF_RANGE',
        'El resultado supera el importe permitido.',
      );
    if (result.lte(0))
      throw new AuthError(
        422,
        'CONVERSION_AMOUNT_TOO_SMALL',
        'El resultado es menor que la precisión admitida.',
      );

    return {
      sourceCurrencyCode: data.sourceCurrencyCode,
      targetCurrencyCode: data.targetCurrencyCode,
      sourceAmount: sourceAmount.toFixed(8),
      convertedAmount: result.toFixed(8),
      rate: rate.rate,
      provider: rates.provider,
      referenceDate: rate.referenceDate,
      fetchedAt: rate.fetchedAt,
      expiresAt: rate.expiresAt,
      rounding: { mode: 'HALF_UP' as const, decimalPlaces: 8 as const },
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(
      503,
      'CONVERSION_UNAVAILABLE',
      'El cálculo de conversión no está disponible temporalmente.',
    );
  }
}
