import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_CURRENCIES } from '../../src/config/supported-currencies.js';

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

  it('limita el catálogo a las cuatro monedas aprobadas', () => {
    expect([...SUPPORTED_CURRENCIES].sort()).toEqual(['ARS', 'COP', 'PEN', 'USD']);
  });

  it('consulta solo monedas activas y soportadas, ordenadas y con campos públicos', async () => {
    expect(await listActiveCurrencies()).toEqual([
      {
        code: 'USD',
        name: 'Dólar estadounidense',
        symbol: '$',
        decimalPlaces: 2,
      },
    ]);

    expect(mocks.findCurrencies).toHaveBeenCalledWith({
      where: {
        active: true,
        code: { in: [...SUPPORTED_CURRENCIES] },
      },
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
