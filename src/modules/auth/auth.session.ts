import { prisma } from '../../config/database.js';
import { AuthError } from './auth.errors.js';
import type { createAccessTokenService } from './auth.jwt.js';
import { createOpaqueToken } from './auth.tokens.js';

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

type AccessTokenIssuer = Pick<ReturnType<typeof createAccessTokenService>, 'issue'>;

export async function createAuthSession(userId: string, accessTokens: AccessTokenIssuer) {
  const refresh = createOpaqueToken();

  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  return prisma.$transaction(async (transaction) => {
    const session = await transaction.authSession.create({
      data: {
        userId,
        expiresAt,

        refreshTokens: {
          create: {
            tokenHash: refresh.tokenHash,
            expiresAt,
          },
        },
      },

      select: {
        id: true,
        expiresAt: true,
      },
    });

    const access = accessTokens.issue(userId, session.id);

    // El controlador colocará refreshToken en una
    // cookie HttpOnly; no debe devolverlo en el JSON.
    return {
      ...access,
      refreshToken: refresh.token,
      refreshExpiresAt: session.expiresAt,
    };
  });
}

export async function requireAuthSession(userId: string, sessionId: string) {
  const session = await prisma.authSession.findFirst({
    where: {
      id: sessionId,
      userId,
    },

    select: {
      id: true,
      userId: true,
      expiresAt: true,
      revokedAt: true,

      user: {
        select: {
          id: true,
          isActive: true,
          emailVerifiedAt: true,
        },
      },
    },
  });

  if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
    throw new AuthError(
      401,
      'UNAUTHORIZED',
      'La sesión no es válida o ha vencido. Inicia sesión nuevamente.',
    );
  }

  if (!session.user.isActive) {
    throw new AuthError(403, 'ACCOUNT_DISABLED', 'La cuenta no está activa.');
  }

  if (!session.user.emailVerifiedAt) {
    throw new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Debes verificar tu correo electrónico.');
  }

  return session;
}

export async function revokeAuthSession(userId: string, sessionId: string): Promise<void> {
  await prisma.authSession.updateMany({
    where: {
      id: sessionId,
      userId,
      revokedAt: null,
    },

    data: {
      revokedAt: new Date(),
    },
  });
}
