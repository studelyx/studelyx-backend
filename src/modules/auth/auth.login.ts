import { prisma } from '../../config/database.js';
import { AuthError } from './auth.errors.js';
import type { createAccessTokenService } from './auth.jwt.js';
import { createDummyPasswordHash, verifyPassword } from './auth.password.js';
import { loginSchema } from './auth.schemas.js';
import { createAuthSession } from './auth.session.js';

const publicUserSelect = {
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
} as const;

type AccessTokenIssuer = Pick<ReturnType<typeof createAccessTokenService>, 'issue'>;

let dummyPasswordHash: Promise<string> | undefined;

function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= createDummyPasswordHash().catch((error: unknown) => {
    dummyPasswordHash = undefined;
    throw error;
  });

  return dummyPasswordHash;
}

export async function loginUser(input: unknown, accessTokens: AccessTokenIssuer) {
  const data = loginSchema.parse(input);

  const user = await prisma.user.findUnique({
    where: {
      email: data.email,
    },

    select: {
      ...publicUserSelect,
      passwordHash: true,
      isActive: true,
    },
  });

  // Incluso si el correo no existe, hacemos una comparación.
  // Esto reduce las diferencias de tiempo entre ambos casos.
  const comparisonHash = user?.passwordHash ?? (await getDummyPasswordHash());

  const passwordMatches = await verifyPassword(data.password, comparisonHash);

  if (!user || !user.passwordHash || !passwordMatches) {
    throw new AuthError(401, 'INVALID_CREDENTIALS', 'El correo o la contraseña no son correctos.');
  }

  if (!user.isActive) {
    throw new AuthError(403, 'ACCOUNT_DISABLED', 'La cuenta no está activa.');
  }

  if (!user.emailVerifiedAt) {
    throw new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Debes verificar tu correo electrónico.');
  }

  // La sesión comprobará bajo bloqueo que la contraseña validada
  // sigue siendo la vigente después de la comparación con Argon2id.
  const session = await createAuthSession(user.id, user.passwordHash, accessTokens);

  const { passwordHash: _passwordHash, isActive: _isActive, ...publicUser } = user;

  return {
    user: publicUser,
    ...session,
  };
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: publicUserSelect,
  });

  if (!user) {
    throw new AuthError(401, 'UNAUTHORIZED', 'La sesión no es válida. Inicia sesión nuevamente.');
  }

  return user;
}
