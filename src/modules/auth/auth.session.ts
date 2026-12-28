import { prisma } from '../../config/database.js';
import { AuthError } from './auth.errors.js';
import type { createAccessTokenService } from './auth.jwt.js';
import { createOpaqueToken, hashOpaqueToken } from './auth.tokens.js';

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

type AccessTokenIssuer = Pick<ReturnType<typeof createAccessTokenService>, 'issue'>;

type SessionStatus = {
  expiresAt: Date;
  revokedAt: Date | null;
};

type AccountStatus = {
  isActive: boolean;
  emailVerifiedAt: Date | null;
};

type LockedLoginUser = AccountStatus & {
  passwordHash: string | null;
};

function unauthorizedSession(): AuthError {
  return new AuthError(
    401,
    'UNAUTHORIZED',
    'La sesión no es válida o ha vencido. Inicia sesión nuevamente.',
  );
}

function assertActiveSession(session: SessionStatus, now: Date): void {
  if (session.revokedAt !== null || session.expiresAt.getTime() <= now.getTime()) {
    throw unauthorizedSession();
  }
}

function assertEligibleAccount(account: AccountStatus): void {
  if (!account.isActive) {
    throw new AuthError(403, 'ACCOUNT_DISABLED', 'La cuenta no está activa.');
  }

  if (!account.emailVerifiedAt) {
    throw new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Debes verificar tu correo electrónico.');
  }
}

export async function createAuthSession(
  userId: string,
  expectedPasswordHash: string,
  accessTokens: AccessTokenIssuer,
) {
  const refresh = createOpaqueToken();

  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  return prisma.$transaction(
    async (transaction) => {
      // Coordinamos la creación de sesiones con los cambios de contraseña.
      // La comparación con Argon2id ya se realizó antes de adquirir este bloqueo.
      const [lockedUser] = await transaction.$queryRaw<LockedLoginUser[]>`
        SELECT "passwordHash", "isActive", "emailVerifiedAt"
        FROM "public"."User"
        WHERE "id" = ${userId}
        FOR UPDATE
      `;

      // Una contraseña validada anteriormente puede haber cambiado
      // mientras el inicio de sesión esperaba adquirir el bloqueo.
      if (
        !lockedUser ||
        !lockedUser.passwordHash ||
        lockedUser.passwordHash !== expectedPasswordHash
      ) {
        throw new AuthError(
          401,
          'INVALID_CREDENTIALS',
          'El correo o la contraseña no son correctos.',
        );
      }

      assertEligibleAccount(lockedUser);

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
    },
    {
      isolationLevel: 'ReadCommitted',
    },
  );
}

export async function refreshAuthSession(refreshToken: unknown, accessTokens: AccessTokenIssuer) {
  const tokenHash = hashOpaqueToken(refreshToken);

  if (!tokenHash) {
    throw unauthorizedSession();
  }

  const result = await prisma.$transaction(
    async (transaction) => {
      const candidate = await transaction.authRefreshToken.findUnique({
        where: {
          tokenHash,
        },

        select: {
          sessionId: true,
        },
      });

      if (!candidate) {
        throw unauthorizedSession();
      }

      // Serializa las renovaciones y revocaciones de la misma sesión.
      const [lockedSession] = await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "public"."AuthSession"
        WHERE "id" = ${candidate.sessionId}
        FOR UPDATE
      `;

      if (!lockedSession) {
        throw unauthorizedSession();
      }

      // Volvemos a consultar después de adquirir el bloqueo.
      // Otra transacción pudo utilizar el token mientras esperábamos.
      const token = await transaction.authRefreshToken.findUnique({
        where: {
          tokenHash,
        },

        select: {
          id: true,
          expiresAt: true,
          usedAt: true,

          session: {
            select: {
              id: true,
              userId: true,
              expiresAt: true,
              revokedAt: true,

              user: {
                select: {
                  isActive: true,
                  emailVerifiedAt: true,
                },
              },
            },
          },
        },
      });

      if (!token || token.session.id !== lockedSession.id) {
        throw unauthorizedSession();
      }

      const now = new Date();
      const session = token.session;

      assertActiveSession(session, now);

      if (token.usedAt !== null) {
        // La reutilización invalida toda la sesión asociada.
        const revoked = await transaction.authSession.updateMany({
          where: {
            id: session.id,
            userId: session.userId,
            revokedAt: null,
          },

          data: {
            revokedAt: now,
          },
        });

        if (revoked.count !== 1) {
          throw unauthorizedSession();
        }

        // No lanzar el error aquí: se debe confirmar la revocación.
        return {
          kind: 'reused' as const,
        };
      }

      if (token.expiresAt.getTime() <= now.getTime()) {
        throw unauthorizedSession();
      }

      assertEligibleAccount(session.user);

      const consumed = await transaction.authRefreshToken.updateMany({
        where: {
          id: token.id,
          usedAt: null,
          expiresAt: {
            gt: now,
          },
        },

        data: {
          usedAt: now,
        },
      });

      if (consumed.count !== 1) {
        throw unauthorizedSession();
      }

      const nextRefresh = createOpaqueToken();

      await transaction.authRefreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: nextRefresh.tokenHash,

          // La rotación no amplía la duración máxima de la sesión.
          expiresAt: session.expiresAt,
        },

        select: {
          id: true,
        },
      });

      const access = accessTokens.issue(session.userId, session.id);

      return {
        kind: 'rotated' as const,

        data: {
          ...access,
          refreshToken: nextRefresh.token,
          refreshExpiresAt: session.expiresAt,
        },
      };
    },
    {
      isolationLevel: 'ReadCommitted',
    },
  );

  // La revocación por reutilización ya se confirmó en PostgreSQL.
  if (result.kind === 'reused') {
    throw unauthorizedSession();
  }

  return result.data;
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

  if (!session) {
    throw unauthorizedSession();
  }

  assertActiveSession(session, new Date());
  assertEligibleAccount(session.user);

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

export async function revokeAuthSessionByRefreshToken(refreshToken: unknown): Promise<void> {
  const tokenHash = hashOpaqueToken(refreshToken);

  if (!tokenHash) {
    throw unauthorizedSession();
  }

  // Revoca exclusivamente la sesión asociada al hash.
  // La actualización adquiere el bloqueo de escritura de la sesión.
  // Un token previamente utilizado también puede identificarla,
  // pero nunca permite generar nuevas credenciales.
  await prisma.authSession.updateMany({
    where: {
      revokedAt: null,
      refreshTokens: {
        some: {
          tokenHash,
        },
      },
    },

    data: {
      revokedAt: new Date(),
    },
  });

  // Si no hay una sesión asociada o ya fue revocada,
  // el cierre finaliza sin revelar esa información.
}
