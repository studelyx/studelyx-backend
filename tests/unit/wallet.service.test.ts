import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';

import { RequestValidationError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({
  rates: vi.fn(),
  findWallet: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    wallet: {
      findUnique: mocks.findWallet,
    },
  },
}));

vi.mock('../../src/modules/exchange-rates/exchange-rates.service.js', () => ({
  getExchangeRates: mocks.rates,
}));

import { getOwnWallet } from '../../src/modules/wallet/wallet.service.js';

function walletRow(amount = '100', active = true) {
  return {
    id: 'wallet-a',
    balances: [
      {
        currencyCode: 'USD',
        amount: new Prisma.Decimal(amount),
        currency: { decimalPlaces: 2, active },
      },
    ],
  };
}

describe('Consulta de billetera propia', () => {
  beforeEach(() => {
    mocks.findWallet.mockResolvedValue(walletRow());
    mocks.rates.mockRejectedValue(new Error('Caché no disponible'));
  });

  it('consulta por propietario y conserva un balance de moneda inactiva', async () => {
    mocks.findWallet.mockResolvedValue(walletRow('100', false));

    const result = await getOwnWallet('user-a');

    expect(mocks.findWallet).toHaveBeenCalledWith({
      where: { userId: 'user-a' },
      select: {
        id: true,
        balances: {
          orderBy: { currencyCode: 'asc' },
          select: {
            currencyCode: true,
            amount: true,
            currency: {
              select: {
                decimalPlaces: true,
                active: true,
              },
            },
          },
        },
      },
    });

    expect(result).toEqual({
      id: 'wallet-a',
      balances: [
        {
          currencyCode: 'USD',
          amount: '100.00000000',
          decimalPlaces: 2,
          active: false,
        },
      ],
      totalUsd: null,
      totalUsdReason: 'INACTIVE_CURRENCY',
    });
  });

  it('conserva los saldos por moneda sin sumarlos cuando faltan tasas', async () => {
    mocks.findWallet.mockResolvedValue({
      id: 'wallet-a',
      balances: [
        {
          currencyCode: 'PEN',
          amount: new Prisma.Decimal('25.75'),
          currency: { decimalPlaces: 2, active: true },
        },
        {
          currencyCode: 'USD',
          amount: new Prisma.Decimal('100'),
          currency: { decimalPlaces: 2, active: true },
        },
      ],
    });

    expect(await getOwnWallet('user-a')).toEqual({
      id: 'wallet-a',
      balances: [
        { currencyCode: 'PEN', amount: '25.75000000', decimalPlaces: 2, active: true },
        { currencyCode: 'USD', amount: '100.00000000', decimalPlaces: 2, active: true },
      ],
      totalUsd: null,
      totalUsdReason: 'RATES_UNAVAILABLE',
    });
  });

  it.each([
    ['0', '0.00000000'],
    ['0.00000001', '0.00000001'],
    ['123.12345678', '123.12345678'],
    ['999999999999.99999999', '999999999999.99999999'],
  ])('preserva exactamente el importe %s', async (stored, expected) => {
    mocks.findWallet.mockResolvedValue(walletRow(stored));

    const result = await getOwnWallet('user-a');

    expect(result.balances[0]?.amount).toBe(expected);
    expect(result.totalUsd).toBe(expected);
    expect(mocks.rates).not.toHaveBeenCalled();
    expect(typeof result.balances[0]?.amount).toBe('string');
  });

  it('responde con un error de billetera ausente', async () => {
    mocks.findWallet.mockResolvedValue(null);

    await expect(getOwnWallet('user-a')).rejects.toMatchObject({
      status: 404,
      code: 'WALLET_NOT_FOUND',
    });
  });

  it('no inventa balances cuando no hay registros', async () => {
    mocks.findWallet.mockResolvedValue({
      id: 'wallet-a',
      balances: [],
    });

    expect(await getOwnWallet('user-a')).toEqual({
      id: 'wallet-a',
      balances: [],
      totalUsd: null,
      totalUsdReason: 'NO_BALANCES',
    });
  });

  it('propaga un fallo de PostgreSQL al manejador superior', async () => {
    const failure = new Error('Fallo interno simulado');

    mocks.findWallet.mockRejectedValue(failure);

    await expect(getOwnWallet('user-a')).rejects.toBe(failure);
  });
});

function pen() {
  const wallet = walletRow('375');
  wallet.balances[0].currencyCode = 'PEN';
  return wallet;
}

const rates = {
  baseCurrencyCode: 'USD',
  rates: [
    { quoteCurrencyCode: 'PEN', rate: '3.750000000000', expiresAt: '2099-01-01T00:00:00.000Z' },
  ],
};

describe('Integración de valoración', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.findWallet.mockResolvedValue(pen());
  });

  afterEach(() => vi.useRealTimers());

  it.each(['NaN', 'Infinity', '-1', '1000000000000', '1.000000001'])(
    'propaga importe corrupto %s',
    async (amount) => {
      mocks.findWallet.mockResolvedValue(walletRow(amount));
      await expect(getOwnWallet('a')).rejects.toThrow('Importe de balance inválido');
      expect(mocks.rates).not.toHaveBeenCalled();
    },
  );

  it('propaga balances duplicados', async () => {
    const wallet = pen();
    wallet.balances.push(wallet.balances[0]);
    mocks.findWallet.mockResolvedValue(wallet);
    await expect(getOwnWallet('a')).rejects.toThrow('Balance inválido');
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('rechaza una moneda desconocida sin consultar tasas', async () => {
    const wallet = pen();
    wallet.balances[0].currencyCode = 'XYZ';
    mocks.findWallet.mockResolvedValue(wallet);
    expect((await getOwnWallet('a')).totalUsdReason).toBe('UNSUPPORTED_CURRENCY');
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('clasifica la base USD no disponible sin crear su balance', async () => {
    mocks.rates.mockRejectedValue(
      new RequestValidationError([{ field: 'base', message: 'Inactiva' }]),
    );
    const result = await getOwnWallet('a');
    expect(result.totalUsdReason).toBe('INACTIVE_CURRENCY');
    expect(result.balances).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('incluye la lectura en el presupuesto y permite resolver USD localmente', async () => {
    mocks.findWallet.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(15000);
      return pen();
    });
    expect((await getOwnWallet('a')).totalUsdReason).toBe('RATES_UNAVAILABLE');
    mocks.findWallet.mockResolvedValue(walletRow());
    expect((await getOwnWallet('a', 0)).totalUsd).toBe('100.00000000');
    expect(mocks.rates).not.toHaveBeenCalled();
  });

  it('acepta una respuesta a los 5999 ms y limpia el temporizador', async () => {
    mocks.rates.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(rates), 5999)),
    );
    const pending = getOwnWallet('a');
    await vi.advanceTimersByTimeAsync(5999);
    expect((await pending).totalUsd).toBe('100.00000000');
    expect(mocks.rates).toHaveBeenCalledExactlyOnceWith('USD');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignora una respuesta tardía aunque aún no se haya ejecutado el temporizador', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      mocks.rates.mockImplementation(async () => {
        clock.mockReturnValue(6001);
        return rates;
      });
      expect((await getOwnWallet('a')).totalUsdReason).toBe('RATES_UNAVAILABLE');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it('limita la espera a 6000 ms y observa el rechazo tardío', async () => {
    let reject!: (reason: Error) => void;
    mocks.rates.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const pending = getOwnWallet('a');
    await vi.advanceTimersByTimeAsync(6000);
    expect((await pending).totalUsdReason).toBe('RATES_UNAVAILABLE');
    reject(new Error('Fallo posterior'));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('conserva la consulta compartida cuando vence un consumidor', async () => {
    let finish!: (value: typeof rates) => void;
    const shared = new Promise<typeof rates>((resolve) => {
      finish = resolve;
    });
    mocks.rates.mockReturnValue(shared);
    const first = getOwnWallet('a', performance.now() - 14000);
    const second = getOwnWallet('b');
    await vi.advanceTimersByTimeAsync(1000);
    expect((await first).totalUsdReason).toBe('RATES_UNAVAILABLE');
    expect(vi.getTimerCount()).toBe(1);
    finish(rates);
    expect((await second).totalUsd).toBe('100.00000000');
    expect(mocks.rates).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
