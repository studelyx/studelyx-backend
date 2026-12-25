import { prisma } from '../../config/database.js';
import { readInitialUsdBalance } from '../../config/service-env.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AuthError } from './auth.errors.js';
import { hashPassword } from './auth.password.js';
import { registerSchema } from './auth.schemas.js';

const INITIAL_CURRENCIES = ['USD', 'ARS', 'COP', 'PEN'];

function translateRegistrationError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const target = error.meta?.target;
    const fields = Array.isArray(target)
      ? target.join(' ')
      : typeof target === 'string'
        ? target
        : '';

    if (fields.includes('email')) {
      throw new AuthError(409, 'EMAIL_TAKEN', 'El correo electrónico ya está registrado.');
    }

    if (fields.includes('phoneNumber')) {
      throw new AuthError(409, 'PHONE_TAKEN', 'El teléfono ya está registrado.');
    }

    if (fields.includes('nickname')) {
      throw new AuthError(409, 'NICKNAME_TAKEN', 'El nickname ya está registrado.');
    }

    throw new AuthError(
      409,
      'USER_ALREADY_EXISTS',
      'Ya existe una cuenta con alguno de los datos proporcionados.',
    );
  }

  throw error;
}

export async function registerUser(input: unknown) {
  const data = registerSchema.parse(input);

  const initialUsdBalance = readInitialUsdBalance();

  if (initialUsdBalance === undefined) {
    console.error('Configuración ausente o inválida: INITIAL_USD_BALANCE.');

    throw new AuthError(
      503,
      'REGISTRATION_UNAVAILABLE',
      'El registro no está disponible temporalmente. Inténtalo más tarde.',
    );
  }

  const passwordHash = await hashPassword(data.password);

  try {
    return await prisma.$transaction(async (transaction) => {
      const currencies = await transaction.currency.findMany({
        where: {
          code: {
            in: INITIAL_CURRENCIES,
          },
          active: true,
        },
        select: {
          code: true,
        },
      });

      const availableCodes = new Set(currencies.map((currency) => currency.code));

      const allCurrenciesAvailable = INITIAL_CURRENCIES.every((code) => availableCodes.has(code));

      if (!allCurrenciesAvailable) {
        throw new AuthError(
          503,
          'REGISTRATION_UNAVAILABLE',
          'El registro no está disponible temporalmente. Inténtalo más tarde.',
        );
      }

      return transaction.user.create({
        data: {
          email: data.email,
          passwordHash,
          phoneNumber: data.phoneNumber,
          countryCode: data.countryCode,
          firstName: data.firstName,
          lastName: data.lastName,
          nickname: data.nickname,

          wallet: {
            create: {
              balances: {
                create: INITIAL_CURRENCIES.map((currencyCode) => ({
                  currencyCode,
                  amount: currencyCode === 'USD' ? initialUsdBalance : '0.00',
                })),
              },
            },
          },
        },

        select: {
          id: true,
          publicId: true,
          email: true,
          firstName: true,
          lastName: true,
          nickname: true,
          phoneNumber: true,
          countryCode: true,
          emailVerifiedAt: true,
          createdAt: true,

          wallet: {
            select: {
              id: true,
              balances: {
                select: {
                  currencyCode: true,
                  amount: true,
                },
              },
            },
          },
        },
      });
    });
  } catch (error) {
    translateRegistrationError(error);
  }
}
