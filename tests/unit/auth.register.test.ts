import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  findCurrencies: vi.fn(),
  createUser: vi.fn(),
  hashPassword: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock('../../src/modules/auth/auth.password.js', () => ({
  hashPassword: mocks.hashPassword,
}));

import { registerUser } from '../../src/modules/auth/auth.register.js';

const validInput = {
  email: ' ESTUDIANTE@EXAMPLE.COM ',
  password: 'UnaClaveLarga2026!',
  phoneNumber: '+573001234567',
  countryCode: 'co',
};

describe('Servicio de registro', () => {
  beforeEach(() => {
    vi.stubEnv('INITIAL_USD_BALANCE', '150.00');

    const transaction = {
      currency: {
        findMany: mocks.findCurrencies,
      },
      user: {
        create: mocks.createUser,
      },
    };

    mocks.transaction.mockImplementation(
      async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
    );

    mocks.hashPassword.mockResolvedValue('hash-de-prueba');

    mocks.findCurrencies.mockResolvedValue([
      { code: 'USD' },
      { code: 'ARS' },
      { code: 'COP' },
      { code: 'PEN' },
    ]);

    mocks.createUser.mockResolvedValue({
      id: 'user-1',
      publicId: 'public-1',
      email: 'estudiante@example.com',
      wallet: {
        id: 'wallet-1',
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('crea usuario y billetera con cuatro balances dentro de la transacción', async () => {
    const result = await registerUser(validInput);

    expect(mocks.hashPassword).toHaveBeenCalledWith(validInput.password);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'estudiante@example.com',
          countryCode: 'CO',
          passwordHash: 'hash-de-prueba',

          wallet: {
            create: {
              balances: {
                create: [
                  { currencyCode: 'USD', amount: '150.00' },
                  { currencyCode: 'ARS', amount: '0.00' },
                  { currencyCode: 'COP', amount: '0.00' },
                  { currencyCode: 'PEN', amount: '0.00' },
                ],
              },
            },
          },
        }),

        select: expect.objectContaining({
          id: true,
          email: true,
        }),
      }),
    );

    const createArguments = mocks.createUser.mock.calls[0]?.[0];

    expect(createArguments.select).not.toHaveProperty('passwordHash');

    expect(result).not.toHaveProperty('passwordHash');
    expect(result.id).toBe('user-1');
  });

  it('utiliza un saldo USD personalizado sin modificar las otras monedas', async () => {
    vi.stubEnv('INITIAL_USD_BALANCE', '250.5');

    await registerUser(validInput);

    const createArguments = mocks.createUser.mock.calls[0]?.[0];

    expect(createArguments.data.wallet.create.balances.create).toEqual([
      { currencyCode: 'USD', amount: '250.50' },
      { currencyCode: 'ARS', amount: '0.00' },
      { currencyCode: 'COP', amount: '0.00' },
      { currencyCode: 'PEN', amount: '0.00' },
    ]);
  });

  it('permite crear una billetera con los cuatro balances en cero', async () => {
    vi.stubEnv('INITIAL_USD_BALANCE', '0');

    await registerUser(validInput);

    const createArguments = mocks.createUser.mock.calls[0]?.[0];

    expect(createArguments.data.wallet.create.balances.create).toEqual([
      { currencyCode: 'USD', amount: '0.00' },
      { currencyCode: 'ARS', amount: '0.00' },
      { currencyCode: 'COP', amount: '0.00' },
      { currencyCode: 'PEN', amount: '0.00' },
    ]);
  });

  it('rechaza el registro cuando no existe un saldo inicial configurado', async () => {
    vi.stubEnv('INITIAL_USD_BALANCE', undefined);

    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 503,
      code: 'REGISTRATION_UNAVAILABLE',
    });

    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.createUser).not.toHaveBeenCalled();

    expect(console.error).toHaveBeenCalledWith(
      'Configuración ausente o inválida: INITIAL_USD_BALANCE.',
    );
  });

  it('rechaza el registro si el saldo inicial está configurado incorrectamente', async () => {
    vi.stubEnv('INITIAL_USD_BALANCE', '-100');

    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 503,
      code: 'REGISTRATION_UNAVAILABLE',
    });

    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.createUser).not.toHaveBeenCalled();

    expect(console.error).toHaveBeenCalledWith(
      'Configuración ausente o inválida: INITIAL_USD_BALANCE.',
    );
  });

  it('no intenta crear el usuario si falta una moneda activa', async () => {
    mocks.findCurrencies.mockResolvedValue([{ code: 'USD' }, { code: 'ARS' }, { code: 'COP' }]);

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 503,
      code: 'REGISTRATION_UNAVAILABLE',
    });

    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it.each([
    ['email', 'EMAIL_TAKEN'],
    ['phoneNumber', 'PHONE_TAKEN'],
    ['nickname', 'NICKNAME_TAKEN'],
  ])('traduce el duplicado de %s a un error claro', async (field, code) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          target: [field],
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code,
    });
  });

  it('propaga un fallo inesperado sin devolver un registro exitoso', async () => {
    const databaseError = new Error('Database unavailable');

    mocks.createUser.mockRejectedValue(databaseError);

    await expect(registerUser(validInput)).rejects.toBe(databaseError);
  });
});
