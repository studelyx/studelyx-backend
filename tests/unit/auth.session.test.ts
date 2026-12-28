import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  transactionCompleted: vi.fn(),
  createSession: vi.fn(),
  findSession: vi.fn(),
  revokeSession: vi.fn(),
  revokeSessionInTransaction: vi.fn(),
  lockUser: vi.fn(),
  lockSession: vi.fn(),
  findRefreshToken: vi.fn(),
  consumeRefreshToken: vi.fn(),
  createRefreshToken: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    $transaction: mocks.transaction,
    authSession: {
      findFirst: mocks.findSession,
      updateMany: mocks.revokeSession,
    },
  },
}));

import {
  createAuthSession,
  refreshAuthSession,
  requireAuthSession,
  revokeAuthSession,
  revokeAuthSessionByRefreshToken,
} from '../../src/modules/auth/auth.session.js';

const accessTokens = {
  issue: vi.fn(),
};

const originalRefreshToken = 'a'.repeat(64);
const validatedPasswordHash = 'hash-validado-de-prueba';

function validLoginUser() {
  return {
    passwordHash: validatedPasswordHash,
    isActive: true,
    emailVerifiedAt: new Date('2026-12-20T12:00:00Z'),
  };
}

function validSession() {
  return {
    id: 'session-1',
    userId: 'user-1',
    expiresAt: new Date('2026-12-28T12:00:00Z'),
    revokedAt: null,
    user: {
      id: 'user-1',
      isActive: true,
      emailVerifiedAt: new Date('2026-12-20T12:00:00Z'),
    },
  };
}

function validRefreshToken() {
  return {
    id: 'refresh-token-1',
    expiresAt: new Date('2026-12-28T12:00:00Z'),
    usedAt: null,
    session: validSession(),
  };
}

function prepareRefreshToken(token: unknown = validRefreshToken()) {
  mocks.findRefreshToken
    .mockResolvedValueOnce({
      sessionId: 'session-1',
    })
    .mockResolvedValueOnce(token);
}

describe('Sesiones de autenticación', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));

    const transaction = {
      $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join(' ');

        if (sql.includes('FROM "public"."User"')) {
          return mocks.lockUser(strings, ...values);
        }

        if (sql.includes('FROM "public"."AuthSession"')) {
          return mocks.lockSession(strings, ...values);
        }

        throw new Error('Consulta SQL inesperada en la prueba de sesiones.');
      },

      authSession: {
        create: mocks.createSession,
        updateMany: mocks.revokeSessionInTransaction,
      },

      authRefreshToken: {
        findUnique: mocks.findRefreshToken,
        updateMany: mocks.consumeRefreshToken,
        create: mocks.createRefreshToken,
      },
    };

    mocks.transaction.mockImplementation(
      async (callback: (client: typeof transaction) => Promise<unknown>) => {
        const result = await callback(transaction);

        mocks.transactionCompleted(result);

        return result;
      },
    );

    mocks.createSession.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date('2026-12-28T12:00:00Z'),
    });

    mocks.findSession.mockResolvedValue(validSession());
    mocks.revokeSession.mockResolvedValue({ count: 1 });

    mocks.revokeSessionInTransaction.mockResolvedValue({
      count: 1,
    });

    mocks.lockUser.mockResolvedValue([validLoginUser()]);

    mocks.lockSession.mockResolvedValue([
      {
        id: 'session-1',
      },
    ]);

    mocks.findRefreshToken.mockResolvedValue(null);

    mocks.consumeRefreshToken.mockResolvedValue({
      count: 1,
    });

    mocks.createRefreshToken.mockResolvedValue({
      id: 'refresh-token-2',
    });

    accessTokens.issue.mockReturnValue({
      accessToken: 'jwt-de-prueba',
      expiresIn: 900,
      tokenType: 'Bearer' as const,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('crea una sesión guardando solo el hash del refresh token', async () => {
    const result = await createAuthSession('user-1', validatedPasswordHash, accessTokens);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'ReadCommitted',
    });

    expect(mocks.lockUser).toHaveBeenCalledTimes(1);
    expect(mocks.lockSession).not.toHaveBeenCalled();

    expect(mocks.createSession).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        expiresAt: new Date('2026-12-28T12:00:00Z'),
        refreshTokens: {
          create: {
            tokenHash: hashOpaqueToken(result.refreshToken),
            expiresAt: new Date('2026-12-28T12:00:00Z'),
          },
        },
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });

    expect(accessTokens.issue).toHaveBeenCalledExactlyOnceWith('user-1', 'session-1');

    const savedData = mocks.createSession.mock.calls[0]?.[0];

    expect(JSON.stringify(savedData)).not.toContain(result.refreshToken);
    expect(JSON.stringify(savedData)).not.toContain(validatedPasswordHash);

    expect(result.accessToken).toBe('jwt-de-prueba');
    expect(result.expiresIn).toBe(900);
    expect(result.tokenType).toBe('Bearer');
    expect(result.refreshExpiresAt).toEqual(new Date('2026-12-28T12:00:00Z'));

    expect(result).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(result)).not.toContain(validatedPasswordHash);

    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
  });

  describe('Coordinación entre login y creación de sesiones', () => {
    it('bloquea el usuario antes de crear la sesión y emitir el JWT', async () => {
      await createAuthSession('user-1', validatedPasswordHash, accessTokens);

      expect(mocks.lockUser).toHaveBeenCalledTimes(1);
      expect(mocks.lockSession).not.toHaveBeenCalled();

      const lockCall = mocks.lockUser.mock.calls[0];
      const sql = lockCall[0].join(' ');

      expect(sql).toContain('FROM "public"."User"');
      expect(sql).toContain('"passwordHash"');
      expect(sql).toContain('"isActive"');
      expect(sql).toContain('"emailVerifiedAt"');
      expect(sql).toContain('WHERE "id" =');
      expect(sql).toContain('FOR UPDATE');

      expect(lockCall.slice(1)).toEqual(['user-1']);
      expect(sql).not.toContain(validatedPasswordHash);

      const userLock = mocks.lockUser.mock.invocationCallOrder[0];
      const sessionCreation = mocks.createSession.mock.invocationCallOrder[0];
      const tokenIssuance = accessTokens.issue.mock.invocationCallOrder[0];
      const transactionCompletion = mocks.transactionCompleted.mock.invocationCallOrder[0];

      expect(userLock).toBeLessThan(sessionCreation);
      expect(sessionCreation).toBeLessThan(tokenIssuance);
      expect(tokenIssuance).toBeLessThan(transactionCompletion);
    });

    it('rechaza la creación si el usuario desapareció antes de adquirir el bloqueo', async () => {
      mocks.lockUser.mockResolvedValue([]);

      await expect(
        createAuthSession('user-1', validatedPasswordHash, accessTokens),
      ).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'El correo o la contraseña no son correctos.',
      });

      expect(mocks.lockUser).toHaveBeenCalledTimes(1);
      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('rechaza credenciales obsoletas si cambió el hash de la contraseña', async () => {
      mocks.lockUser.mockResolvedValue([
        {
          ...validLoginUser(),
          passwordHash: 'hash-posterior-al-cambio',
        },
      ]);

      await expect(
        createAuthSession('user-1', validatedPasswordHash, accessTokens),
      ).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'El correo o la contraseña no son correctos.',
      });

      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it.each([null, ''])(
      'rechaza la creación cuando la cuenta ya no tiene una contraseña local válida: %s',
      async (passwordHash) => {
        mocks.lockUser.mockResolvedValue([
          {
            ...validLoginUser(),
            passwordHash,
          },
        ]);

        await expect(
          createAuthSession('user-1', validatedPasswordHash, accessTokens),
        ).rejects.toMatchObject({
          status: 401,
          code: 'INVALID_CREDENTIALS',
        });

        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(accessTokens.issue).not.toHaveBeenCalled();
        expect(mocks.transactionCompleted).not.toHaveBeenCalled();
      },
    );

    it('rechaza la creación si la cuenta fue desactivada durante el login', async () => {
      mocks.lockUser.mockResolvedValue([
        {
          ...validLoginUser(),
          isActive: false,
        },
      ]);

      await expect(
        createAuthSession('user-1', validatedPasswordHash, accessTokens),
      ).rejects.toMatchObject({
        status: 403,
        code: 'ACCOUNT_DISABLED',
      });

      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('rechaza la creación si la cuenta perdió la verificación del correo', async () => {
      mocks.lockUser.mockResolvedValue([
        {
          ...validLoginUser(),
          emailVerifiedAt: null,
        },
      ]);

      await expect(
        createAuthSession('user-1', validatedPasswordHash, accessTokens),
      ).rejects.toMatchObject({
        status: 403,
        code: 'EMAIL_NOT_VERIFIED',
      });

      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('prioriza las credenciales obsoletas sobre el estado actual de la cuenta', async () => {
      mocks.lockUser.mockResolvedValue([
        {
          ...validLoginUser(),
          passwordHash: 'hash-posterior-al-cambio',
          isActive: false,
          emailVerifiedAt: null,
        },
      ]);

      await expect(
        createAuthSession('user-1', validatedPasswordHash, accessTokens),
      ).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
      });

      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('propaga el fallo de bloqueo sin crear una sesión', async () => {
      const error = new Error('Error simulado al bloquear el usuario');

      mocks.lockUser.mockRejectedValue(error);

      await expect(createAuthSession('user-1', validatedPasswordHash, accessTokens)).rejects.toBe(
        error,
      );

      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('no completa la transacción si falla la persistencia de la sesión', async () => {
      const error = new Error('Error simulado al crear la sesión');

      mocks.createSession.mockRejectedValue(error);

      await expect(createAuthSession('user-1', validatedPasswordHash, accessTokens)).rejects.toBe(
        error,
      );

      expect(mocks.lockUser).toHaveBeenCalledTimes(1);
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('no completa la creación de sesión si falla la emisión del JWT', async () => {
      const error = new Error('Error simulado al emitir el JWT');

      accessTokens.issue.mockImplementation(() => {
        throw error;
      });

      await expect(createAuthSession('user-1', validatedPasswordHash, accessTokens)).rejects.toBe(
        error,
      );

      expect(mocks.lockUser).toHaveBeenCalledTimes(1);
      expect(mocks.createSession).toHaveBeenCalledTimes(1);
      expect(accessTokens.issue).toHaveBeenCalledTimes(1);
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });
  });

  it('rechaza una sesión inexistente o de otro usuario', async () => {
    mocks.findSession.mockResolvedValue(null);

    await expect(requireAuthSession('user-1', 'session-1')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    expect(mocks.findSession).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'session-1',
          userId: 'user-1',
        },
      }),
    );
  });

  it.each(['2026-12-21T11:59:59Z', '2026-12-21T12:00:00Z'])(
    'rechaza una sesión vencida en %s',
    async (expiresAt) => {
      mocks.findSession.mockResolvedValue({
        ...validSession(),
        expiresAt: new Date(expiresAt),
      });

      await expect(requireAuthSession('user-1', 'session-1')).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });
    },
  );

  it('rechaza una sesión revocada aunque no haya vencido', async () => {
    mocks.findSession.mockResolvedValue({
      ...validSession(),
      revokedAt: new Date('2026-12-21T11:00:00Z'),
    });

    await expect(requireAuthSession('user-1', 'session-1')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('rechaza una cuenta inactiva', async () => {
    const session = validSession();

    mocks.findSession.mockResolvedValue({
      ...session,
      user: {
        ...session.user,
        isActive: false,
      },
    });

    await expect(requireAuthSession('user-1', 'session-1')).rejects.toMatchObject({
      status: 403,
      code: 'ACCOUNT_DISABLED',
    });
  });

  it('rechaza una cuenta sin correo verificado', async () => {
    const session = validSession();

    mocks.findSession.mockResolvedValue({
      ...session,
      user: {
        ...session.user,
        emailVerifiedAt: null,
      },
    });

    await expect(requireAuthSession('user-1', 'session-1')).rejects.toMatchObject({
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
    });
  });

  it('revoca únicamente la sesión indicada del usuario', async () => {
    await revokeAuthSession('user-1', 'session-1');

    expect(mocks.revokeSession).toHaveBeenCalledWith({
      where: {
        id: 'session-1',
        userId: 'user-1',
        revokedAt: null,
      },
      data: {
        revokedAt: new Date('2026-12-21T12:00:00Z'),
      },
    });
  });

  describe('Renovación y rotación de refresh tokens', () => {
    it('renueva la sesión invalidando el token anterior y conservando su vencimiento', async () => {
      prepareRefreshToken();

      const result = await refreshAuthSession(originalRefreshToken, accessTokens);

      expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });

      expect(mocks.findRefreshToken).toHaveBeenCalledTimes(2);

      expect(mocks.findRefreshToken).toHaveBeenNthCalledWith(1, {
        where: {
          tokenHash: hashOpaqueToken(originalRefreshToken),
        },
        select: {
          sessionId: true,
        },
      });

      expect(mocks.lockSession).toHaveBeenCalledTimes(1);
      expect(mocks.lockUser).not.toHaveBeenCalled();

      const lockCall = mocks.lockSession.mock.calls[0];

      expect(lockCall[0].join(' ')).toContain('FOR UPDATE');
      expect(lockCall[1]).toBe('session-1');

      const firstLookup = mocks.findRefreshToken.mock.invocationCallOrder[0];
      const sessionLock = mocks.lockSession.mock.invocationCallOrder[0];
      const secondLookup = mocks.findRefreshToken.mock.invocationCallOrder[1];

      expect(firstLookup).toBeLessThan(sessionLock);
      expect(sessionLock).toBeLessThan(secondLookup);

      expect(mocks.consumeRefreshToken).toHaveBeenCalledWith({
        where: {
          id: 'refresh-token-1',
          usedAt: null,
          expiresAt: {
            gt: new Date('2026-12-21T12:00:00Z'),
          },
        },
        data: {
          usedAt: new Date('2026-12-21T12:00:00Z'),
        },
      });

      expect(result.refreshToken).not.toBe(originalRefreshToken);
      expect(result.refreshExpiresAt).toEqual(new Date('2026-12-28T12:00:00Z'));

      expect(mocks.createRefreshToken).toHaveBeenCalledWith({
        data: {
          sessionId: 'session-1',
          tokenHash: hashOpaqueToken(result.refreshToken),
          expiresAt: new Date('2026-12-28T12:00:00Z'),
        },
        select: {
          id: true,
        },
      });

      const savedData = mocks.createRefreshToken.mock.calls[0]?.[0];

      expect(JSON.stringify(savedData)).not.toContain(result.refreshToken);

      expect(accessTokens.issue).toHaveBeenCalledExactlyOnceWith('user-1', 'session-1');

      expect(result.accessToken).toBe('jwt-de-prueba');
      expect(result.expiresIn).toBe(900);
      expect(result.tokenType).toBe('Bearer');

      expect(mocks.revokeSessionInTransaction).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, null, 'token-invalido', 'a'.repeat(63)])(
      'rechaza un refresh token inválido antes de consultar PostgreSQL',
      async (token) => {
        await expect(refreshAuthSession(token, accessTokens)).rejects.toMatchObject({
          status: 401,
          code: 'UNAUTHORIZED',
        });

        expect(mocks.transaction).not.toHaveBeenCalled();
        expect(accessTokens.issue).not.toHaveBeenCalled();
      },
    );

    it('rechaza un refresh token inexistente', async () => {
      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.lockSession).not.toHaveBeenCalled();
      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('rechaza la renovación si la sesión no puede encontrarse para bloquearla', async () => {
      prepareRefreshToken();

      mocks.lockSession.mockResolvedValue([]);

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.findRefreshToken).toHaveBeenCalledTimes(1);
      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(mocks.createRefreshToken).not.toHaveBeenCalled();
    });

    it('rechaza un refresh token que desapareció antes de la segunda consulta', async () => {
      prepareRefreshToken(null);

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.findRefreshToken).toHaveBeenCalledTimes(2);
      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(mocks.createRefreshToken).not.toHaveBeenCalled();
    });

    it.each(['2026-12-21T11:59:59Z', '2026-12-21T12:00:00Z'])(
      'rechaza un refresh token vencido en %s',
      async (expiresAt) => {
        prepareRefreshToken({
          ...validRefreshToken(),
          expiresAt: new Date(expiresAt),
        });

        await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
          status: 401,
          code: 'UNAUTHORIZED',
        });

        expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
        expect(mocks.createRefreshToken).not.toHaveBeenCalled();
      },
    );

    it('rechaza la renovación de una sesión vencida', async () => {
      prepareRefreshToken({
        ...validRefreshToken(),
        session: {
          ...validSession(),
          expiresAt: new Date('2026-12-21T12:00:00Z'),
        },
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('rechaza la renovación de una sesión revocada', async () => {
      prepareRefreshToken({
        ...validRefreshToken(),
        session: {
          ...validSession(),
          revokedAt: new Date('2026-12-21T11:00:00Z'),
        },
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('rechaza la renovación para una cuenta inactiva', async () => {
      const session = validSession();

      prepareRefreshToken({
        ...validRefreshToken(),
        session: {
          ...session,
          user: {
            ...session.user,
            isActive: false,
          },
        },
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 403,
        code: 'ACCOUNT_DISABLED',
      });

      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('rechaza la renovación para una cuenta sin correo verificado', async () => {
      const session = validSession();

      prepareRefreshToken({
        ...validRefreshToken(),
        session: {
          ...session,
          user: {
            ...session.user,
            emailVerifiedAt: null,
          },
        },
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 403,
        code: 'EMAIL_NOT_VERIFIED',
      });

      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('revoca la sesión ante la reutilización de un refresh token y permite confirmar la transacción', async () => {
      prepareRefreshToken({
        ...validRefreshToken(),
        usedAt: new Date('2026-12-21T11:30:00Z'),
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.revokeSessionInTransaction).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'session-1',
          userId: 'user-1',
          revokedAt: null,
        },
        data: {
          revokedAt: new Date('2026-12-21T12:00:00Z'),
        },
      });

      expect(mocks.transactionCompleted).toHaveBeenCalledExactlyOnceWith({
        kind: 'reused',
      });

      expect(mocks.revokeSession).not.toHaveBeenCalled();
      expect(mocks.consumeRefreshToken).not.toHaveBeenCalled();
      expect(mocks.createRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it('rechaza la renovación si el token anterior no pudo consumirse', async () => {
      prepareRefreshToken();

      mocks.consumeRefreshToken.mockResolvedValue({
        count: 0,
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(mocks.createRefreshToken).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('no completa la transacción si falla la creación del nuevo refresh token', async () => {
      prepareRefreshToken();

      mocks.createRefreshToken.mockRejectedValue(new Error('Error simulado de persistencia'));

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toThrow(
        'Error simulado de persistencia',
      );

      expect(mocks.consumeRefreshToken).toHaveBeenCalledTimes(1);
      expect(accessTokens.issue).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });

    it('no completa la transacción si falla la emisión del access token', async () => {
      prepareRefreshToken();

      accessTokens.issue.mockImplementation(() => {
        throw new Error('Error simulado de emisión');
      });

      await expect(refreshAuthSession(originalRefreshToken, accessTokens)).rejects.toThrow(
        'Error simulado de emisión',
      );

      expect(mocks.consumeRefreshToken).toHaveBeenCalledTimes(1);
      expect(mocks.createRefreshToken).toHaveBeenCalledTimes(1);
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    });
  });

  describe('Revocación mediante refresh token', () => {
    it('revoca únicamente la sesión asociada al hash del refresh token', async () => {
      await revokeAuthSessionByRefreshToken(originalRefreshToken);

      expect(mocks.revokeSession).toHaveBeenCalledExactlyOnceWith({
        where: {
          revokedAt: null,
          refreshTokens: {
            some: {
              tokenHash: hashOpaqueToken(originalRefreshToken),
            },
          },
        },
        data: {
          revokedAt: new Date('2026-12-21T12:00:00Z'),
        },
      });

      expect(JSON.stringify(mocks.revokeSession.mock.calls[0]?.[0])).not.toContain(
        originalRefreshToken,
      );

      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(accessTokens.issue).not.toHaveBeenCalled();
    });

    it.each([undefined, null, 'token-invalido', 'a'.repeat(63)])(
      'rechaza tokens inválidos sin consultar PostgreSQL',
      async (token) => {
        await expect(revokeAuthSessionByRefreshToken(token)).rejects.toMatchObject({
          status: 401,
          code: 'UNAUTHORIZED',
        });

        expect(mocks.revokeSession).not.toHaveBeenCalled();
        expect(mocks.transaction).not.toHaveBeenCalled();
      },
    );

    it('permite repetir el cierre cuando no hay una sesión pendiente de revocar', async () => {
      mocks.revokeSession.mockResolvedValue({
        count: 0,
      });

      await expect(revokeAuthSessionByRefreshToken(originalRefreshToken)).resolves.toBeUndefined();

      expect(mocks.revokeSession).toHaveBeenCalledTimes(1);
    });

    it('propaga los errores de persistencia sin confirmar falsamente el cierre', async () => {
      mocks.revokeSession.mockRejectedValue(new Error('Error simulado de PostgreSQL'));

      await expect(revokeAuthSessionByRefreshToken(originalRefreshToken)).rejects.toThrow(
        'Error simulado de PostgreSQL',
      );

      expect(mocks.revokeSession).toHaveBeenCalledTimes(1);
    });
  });
});
