import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';

const mocks = vi.hoisted(() => ({
  findWallet: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    wallet: {
      findUnique: mocks.findWallet,
    },
  },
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
      totalUsdReason: 'RATES_UNAVAILABLE',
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
      totalUsdReason: 'RATES_UNAVAILABLE',
    });
  });

  it('propaga un fallo de PostgreSQL al manejador superior', async () => {
    const failure = new Error('Fallo interno simulado');

    mocks.findWallet.mockRejectedValue(failure);

    await expect(getOwnWallet('user-a')).rejects.toBe(failure);
  });
});
