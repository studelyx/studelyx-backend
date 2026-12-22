import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  createSession: vi.fn(),
  findSession: vi.fn(),
  revokeSession: vi.fn(),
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
  requireAuthSession,
  revokeAuthSession,
} from '../../src/modules/auth/auth.session.js';

const accessTokens = {
  issue: vi.fn(),
};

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

describe('Sesiones de autenticación', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));

    const transaction = {
      authSession: {
        create: mocks.createSession,
      },
    };

    mocks.transaction.mockImplementation(
      async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
    );

    mocks.createSession.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date('2026-12-28T12:00:00Z'),
    });

    mocks.findSession.mockResolvedValue(validSession());
    mocks.revokeSession.mockResolvedValue({ count: 1 });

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
    const result = await createAuthSession('user-1', accessTokens);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);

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

    expect(accessTokens.issue).toHaveBeenCalledWith('user-1', 'session-1');

    const savedData = mocks.createSession.mock.calls[0]?.[0];

    expect(JSON.stringify(savedData)).not.toContain(result.refreshToken);

    expect(result.accessToken).toBe('jwt-de-prueba');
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
});
