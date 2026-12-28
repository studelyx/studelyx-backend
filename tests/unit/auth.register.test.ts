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
    vi.restoreAllMocks();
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

  it.each([
    ['User_email_key', 'EMAIL_TAKEN', 'El correo electrónico ya está registrado.'],
    ['User_phoneNumber_key', 'PHONE_TAKEN', 'El teléfono ya está registrado.'],
    ['User_nickname_key', 'NICKNAME_TAKEN', 'El nickname ya está registrado.'],
  ])('traduce el índice de adapter-pg %s sin meta.target', async (index, code, message) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          modelName: 'User',
          driverAdapterError: {
            cause: {
              kind: 'UniqueConstraintViolation',
              originalCode: '23505',
              table: 'User',
              constraint: { index },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code,
      message,
    });
  });

  it.each([
    ['email', 'EMAIL_TAKEN'],
    ['phoneNumber', 'PHONE_TAKEN'],
    ['nickname', 'NICKNAME_TAKEN'],
    ['User_email_key', 'EMAIL_TAKEN'],
    ['User_phoneNumber_key', 'PHONE_TAKEN'],
    ['User_nickname_key', 'NICKNAME_TAKEN'],
  ])('conserva la compatibilidad con meta.target textual %s', async (target, code) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code,
    });
  });

  it.each([
    ['User_email_key', 'EMAIL_TAKEN'],
    ['User_phoneNumber_key', 'PHONE_TAKEN'],
    ['User_nickname_key', 'NICKNAME_TAKEN'],
  ])('conserva la compatibilidad con el índice %s dentro de target', async (index, code) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: [index] },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code,
    });
  });

  it('acepta un índice conocido del adaptador sin modelName', async () => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              constraint: { index: 'User_email_key' },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'EMAIL_TAKEN',
    });
  });

  it('acepta target e índice del adaptador cuando ambos coinciden', async () => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          modelName: 'User',
          target: ['phoneNumber'],
          driverAdapterError: {
            cause: {
              constraint: { index: 'User_phoneNumber_key' },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'PHONE_TAKEN',
    });
  });

  it('devuelve un conflicto genérico cuando P2002 no contiene metadatos', async () => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
      message: 'Ya existe una cuenta con alguno de los datos proporcionados.',
    });
  });

  it.each([
    { name: 'metadatos vacíos', meta: {} },
    { name: 'target nulo', meta: { target: null } },
    { name: 'target numérico', meta: { target: 123 } },
    { name: 'target como objeto', meta: { target: { field: 'email' } } },
    { name: 'target como arreglo vacío', meta: { target: [] } },
    { name: 'target con un elemento inválido', meta: { target: [123] } },
    { name: 'target compuesto', meta: { target: ['email', 'nickname'] } },
    { name: 'campo desconocido', meta: { target: ['publicId'] } },
    { name: 'coincidencia parcial de email', meta: { target: 'emailVerifiedAt' } },
    { name: 'índice de otro modelo', meta: { target: 'OtherModel_email_key' } },
    { name: 'modelo diferente', meta: { modelName: 'Wallet', target: ['email'] } },
    { name: 'adaptador nulo', meta: { driverAdapterError: null } },
    { name: 'adaptador textual', meta: { driverAdapterError: 'email' } },
    { name: 'adaptador como arreglo', meta: { driverAdapterError: [] } },
    { name: 'causa ausente', meta: { driverAdapterError: {} } },
    { name: 'causa nula', meta: { driverAdapterError: { cause: null } } },
    {
      name: 'restricción nula',
      meta: { driverAdapterError: { cause: { constraint: null } } },
    },
    {
      name: 'restricción textual',
      meta: { driverAdapterError: { cause: { constraint: 'User_email_key' } } },
    },
    {
      name: 'índice numérico',
      meta: { driverAdapterError: { cause: { constraint: { index: 123 } } } },
    },
    {
      name: 'índice como arreglo',
      meta: {
        driverAdapterError: {
          cause: { constraint: { index: ['User_email_key'] } },
        },
      },
    },
  ])('devuelve un conflicto genérico ante $name', async ({ meta }) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta,
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
      message: 'Ya existe una cuenta con alguno de los datos proporcionados.',
    });
  });

  it.each([
    'User_publicId_key',
    'User_emailVerifiedAt_key',
    'User_email_key_backup',
    'User_phoneNumber_key_extra',
    'User_nickname_key_old',
    'OtherModel_email_key',
    'Wallet_userId_key',
    'Balance_walletId_currencyCode_key',
    'user_email_key',
    'email',
    '',
  ])('no atribuye un campo al índice desconocido "%s"', async (index) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              constraint: { index },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
    });
  });

  it('evita identificar un campo cuando target e índice se contradicen', async () => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          modelName: 'User',
          target: ['email'],
          driverAdapterError: {
            cause: {
              constraint: { index: 'User_nickname_key' },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
    });
  });

  it('rechaza un índice conocido asociado explícitamente a otro modelo', async () => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          modelName: 'Wallet',
          driverAdapterError: {
            cause: {
              constraint: { index: 'User_email_key' },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
    });
  });

  it.each([
    { name: 'con modelName User', model: { modelName: 'User' } },
    { name: 'sin modelName', model: {} },
  ])('devuelve un conflicto genérico si la tabla es otra $name', async ({ model }) => {
    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          ...model,
          driverAdapterError: {
            cause: {
              table: 'Wallet',
              constraint: { index: 'User_email_key' },
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
    });
  });

  it('ignora los mensajes internos de Prisma y PostgreSQL sin registrarlos', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warningLog = vi.spyOn(console, 'warn').mockImplementation(() => {});

    mocks.createUser.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Internal detail: User_email_key', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalMessage: 'Internal detail: User_phoneNumber_key',
            },
          },
        },
      }),
    );

    await expect(registerUser(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'USER_ALREADY_EXISTS',
      message: 'Ya existe una cuenta con alguno de los datos proporcionados.',
    });

    expect(errorLog).not.toHaveBeenCalled();
    expect(warningLog).not.toHaveBeenCalled();
  });

  it.each(['P2003', 'P2025', 'P2034'])(
    'propaga intacto el error Prisma %s aunque incluya un índice conocido',
    async (code) => {
      const databaseError = new Prisma.PrismaClientKnownRequestError('Database operation failed', {
        code,
        clientVersion: '7.10.1',
        meta: {
          target: ['email'],
          driverAdapterError: {
            cause: {
              constraint: { index: 'User_email_key' },
            },
          },
        },
      });

      mocks.createUser.mockRejectedValue(databaseError);

      await expect(registerUser(validInput)).rejects.toBe(databaseError);
    },
  );

  it('propaga un objeto con código P2002 que no pertenece a Prisma', async () => {
    const databaseError = {
      code: 'P2002',
      meta: {
        target: ['email'],
      },
    };

    mocks.createUser.mockRejectedValue(databaseError);

    await expect(registerUser(validInput)).rejects.toBe(databaseError);
  });

  it('propaga un fallo inesperado sin devolver un registro exitoso', async () => {
    const databaseError = new Error('Database unavailable');

    mocks.createUser.mockRejectedValue(databaseError);

    await expect(registerUser(validInput)).rejects.toBe(databaseError);
  });
});
