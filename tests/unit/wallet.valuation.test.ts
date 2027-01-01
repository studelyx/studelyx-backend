import { describe, expect, it } from 'vitest';
import { prepareValuation } from '../../src/modules/wallet/wallet.valuation.js';

const now = Date.parse('2026-12-29T12:00:00Z');
const balance = (currencyCode: string, amount: string, active = true) => ({
  currencyCode,
  amount,
  active,
});
const quote = (
  quoteCurrencyCode: string,
  rate: string,
  expiresAt = '2026-12-29T13:00:00.000Z',
) => ({ quoteCurrencyCode, rate, expiresAt });

function value(
  balances: ReturnType<typeof balance>[],
  rates: ReturnType<typeof quote>[] = [],
  baseCurrencyCode = 'USD',
) {
  const plan = prepareValuation(balances);
  return typeof plan === 'function' ? plan({ baseCurrencyCode, rates }, now) : plan;
}

describe('Valoración exacta en USD', () => {
  it('distingue ausencia de balances y saldos en cero', () => {
    expect(value([])).toEqual({ totalUsd: null, totalUsdReason: 'NO_BALANCES' });
    expect(value([balance('XYZ', '0', false), balance('USD', '0', false)])).toEqual({
      totalUsd: '0.00000000',
      totalUsdReason: null,
    });
  });

  it('conserva el máximo USD y omite ceros ajenos', () => {
    expect(
      value([
        balance('USD', '999999999999.99999999'),
        balance('XYZ', '0'),
        balance('ARS', '0', false),
      ]).totalUsd,
    ).toBe('999999999999.99999999');
  });

  it.each([
    ['PEN', '1', '3', '0.33333333'],
    ['COP', '4000', '4000', '1.00000000'],
    ['ARS', '1500', '1500', '1.00000000'],
    ['PEN', '0.00000001', '2', '0.00000001'],
    ['PEN', '0.00000001', '3', '0.00000000'],
    ['PEN', '0.00000001', '2.000000000001', '0.00000000'],
    ['PEN', '0.00000001', '1.999999999999', '0.00000001'],
    ['PEN', '999999999999.99999999', '0.000000000001', '999999999999999999990000.00000000'],
  ])('divide %s %s entre %s', (code, amount, rate, expected) => {
    expect(value([balance(code, amount)], [quote(code, rate)])).toEqual({
      totalUsd: expected,
      totalUsdReason: null,
    });
  });

  it('suma las cuatro monedas sin mutar ni depender del orden', () => {
    const rows = [
      balance('USD', '100'),
      balance('PEN', '375'),
      balance('COP', '400000'),
      balance('ARS', '150000'),
    ];
    const rates = [quote('PEN', '3.75'), quote('COP', '4000'), quote('ARS', '1500')];
    const before = structuredClone({ rows, rates });
    expect(value(rows, rates).totalUsd).toBe('400.00000000');
    expect(value([...rows].reverse(), rates).totalUsd).toBe('400.00000000');
    expect({ rows, rates }).toEqual(before);
  });

  it('redondea una sola vez la suma de dos tercios de unidad mínima', () => {
    expect(
      value(
        [balance('PEN', '0.00000001'), balance('COP', '0.00000001')],
        [quote('COP', '3'), quote('PEN', '3')],
      ).totalUsd,
    ).toBe('0.00000001');
  });

  it('prioriza moneda desconocida sobre inactiva y disponibilidad de tasas', () => {
    const inactive = balance('PEN', '1', false);
    expect(value([inactive, balance('XYZ', '1')]).totalUsdReason).toBe('UNSUPPORTED_CURRENCY');
    expect(value([inactive, balance('COP', '1')]).totalUsdReason).toBe('INACTIVE_CURRENCY');
    expect(value([balance('USD', '0', false), balance('COP', '1')]).totalUsdReason).toBe(
      'INACTIVE_CURRENCY',
    );
  });

  it('rechaza corrupción antes de clasificar monedas', () => {
    expect(() => value([balance('XYZ', '1'), balance('USD', '0.000000001')])).toThrow();
    expect(() => value([balance('USD', '0'), balance('USD', '0')])).toThrow();
  });

  const rows = [balance('USD', '10'), balance('PEN', '1')];
  const unavailable = { totalUsd: null, totalUsdReason: 'RATES_UNAVAILABLE' };
  it.each([
    '0',
    '-2',
    'NaN',
    'Infinity',
    '1e2',
    '1.0000000000001',
    '1000000000000',
    'x'.repeat(80),
  ])('rechaza tasa %s sin total parcial', (rate) => {
    expect(value(rows, [quote('PEN', rate)])).toEqual(unavailable);
  });

  it('exige la base y exactamente una tasa vigente por saldo positivo', () => {
    const pen = quote('PEN', '3');
    expect(value(rows, [pen], 'COP')).toEqual(unavailable);
    expect(value(rows, [quote('COP', '4')])).toEqual(unavailable);
    expect(value(rows, [pen, pen])).toEqual(unavailable);
    expect(value(rows, [quote('PEN', '3', new Date(now).toISOString())])).toEqual(unavailable);
    expect(value(rows, [quote('PEN', '3', 'inválida')])).toEqual(unavailable);
  });
});
