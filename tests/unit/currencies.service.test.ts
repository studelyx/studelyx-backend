import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findCurrencies: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    currency: {
      findMany: mocks.findCurrencies,
    },
  },
}));

import { listActiveCurrencies } from '../../src/modules/currencies/currencies.service.js';

describe('Catálogo de monedas activas', () => {
  beforeEach(() => {
    mocks.findCurrencies.mockResolvedValue([
      {
        code: 'USD',
        name: 'Dólar estadounidense',
        symbol: '$',
        decimalPlaces: 2,
      },
    ]);
  });

  it('consulta solo monedas activas, ordenadas y con los campos públicos', async () => {
    expect(await listActiveCurrencies()).toEqual([
      {
        code: 'USD',
        name: 'Dólar estadounidense',
        symbol: '$',
        decimalPlaces: 2,
      },
    ]);

    expect(mocks.findCurrencies).toHaveBeenCalledWith({
      where: { active: true },
      orderBy: { code: 'asc' },
      select: {
        code: true,
        name: true,
        symbol: true,
        decimalPlaces: true,
      },
    });
  });

  it('devuelve un catálogo vacío sin crear monedas', async () => {
    mocks.findCurrencies.mockResolvedValue([]);

    expect(await listActiveCurrencies()).toEqual([]);
  });

  it('propaga un fallo de PostgreSQL', async () => {
    const failure = new Error('Fallo interno simulado');

    mocks.findCurrencies.mockRejectedValue(failure);

    await expect(listActiveCurrencies()).rejects.toBe(failure);
  });
});
