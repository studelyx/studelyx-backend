import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
  },
}));

import { consumeAuthRateLimit } from '../../src/modules/auth/auth.rate-limit.js';

const testSecret = '0123456789abcdef'.repeat(4);

describe('Servicio de rate limiting de autenticación', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_RATE_LIMIT_SECRET', testSecret);

    mocks.queryRaw.mockResolvedValue([
      {
        attempts: 1,
        retryAfterSeconds: 900,
      },
    ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['loginIp', ['192.0.2.1'], 100],
    ['loginEmailIp', ['estudiante@example.com', '192.0.2.1'], 10],
    ['loginEmail', ['estudiante@example.com'], 40],
    ['registerIp', ['192.0.2.1'], 20],
    ['verifyEmailIp', ['192.0.2.1'], 30],
    ['refreshIp', ['192.0.2.1'], 100],
    ['logoutIp', ['192.0.2.1'], 100],
    ['resendVerificationIp', ['192.0.2.1'], 20],
    ['resendVerificationEmail', ['estudiante@example.com'], 3],
    ['forgotPasswordIp', ['192.0.2.1'], 20],
    ['forgotPasswordEmail', ['estudiante@example.com'], 3],
    ['resetPasswordIp', ['192.0.2.1'], 20],
  ] as const)('aplica la política %s con su límite correspondiente', async (policy, ids, limit) => {
    await expect(consumeAuthRateLimit(policy, ids)).resolves.toEqual({
      allowed: true,
    });

    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);

    const parameters = mocks.queryRaw.mock.calls[0]?.slice(1);

    expect(parameters).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), 900, limit]);
  });

  it('genera la misma clave para una política e identificadores iguales', async () => {
    await consumeAuthRateLimit('loginEmailIp', ['estudiante@example.com', '192.0.2.1']);
    await consumeAuthRateLimit('loginEmailIp', ['estudiante@example.com', '192.0.2.1']);

    const firstKey = mocks.queryRaw.mock.calls[0]?.[1];
    const secondKey = mocks.queryRaw.mock.calls[1]?.[1];

    expect(firstKey).toBe(secondKey);
  });

  it('separa las claves según la política y los identificadores', async () => {
    await consumeAuthRateLimit('loginIp', ['192.0.2.1']);
    await consumeAuthRateLimit('registerIp', ['192.0.2.1']);
    await consumeAuthRateLimit('loginIp', ['192.0.2.2']);

    const firstKey = mocks.queryRaw.mock.calls[0]?.[1];
    const secondKey = mocks.queryRaw.mock.calls[1]?.[1];
    const thirdKey = mocks.queryRaw.mock.calls[2]?.[1];

    expect(new Set([firstKey, secondKey, thirdKey]).size).toBe(3);
  });

  it('mantiene contadores independientes para login y renovación desde la misma IP', async () => {
    await consumeAuthRateLimit('loginIp', ['192.0.2.1']);
    await consumeAuthRateLimit('refreshIp', ['192.0.2.1']);

    const loginKey = mocks.queryRaw.mock.calls[0]?.[1];
    const refreshKey = mocks.queryRaw.mock.calls[1]?.[1];

    expect(loginKey).not.toBe(refreshKey);
  });

  it('mantiene contadores independientes para renovación y cierre de sesión', async () => {
    await consumeAuthRateLimit('refreshIp', ['192.0.2.1']);
    await consumeAuthRateLimit('logoutIp', ['192.0.2.1']);

    const refreshKey = mocks.queryRaw.mock.calls[0]?.[1];
    const logoutKey = mocks.queryRaw.mock.calls[1]?.[1];

    expect(refreshKey).not.toBe(logoutKey);
  });

  it('mantiene independientes las políticas de reenvío y las políticas existentes', async () => {
    await consumeAuthRateLimit('verifyEmailIp', ['192.0.2.1']);
    await consumeAuthRateLimit('resendVerificationIp', ['192.0.2.1']);

    await consumeAuthRateLimit('loginEmail', ['estudiante@example.com']);
    await consumeAuthRateLimit('resendVerificationEmail', ['estudiante@example.com']);

    const keys = mocks.queryRaw.mock.calls.map((call) => call[1]);

    expect(new Set(keys).size).toBe(4);
  });

  it('mantiene independientes las políticas de recuperación y las políticas existentes', async () => {
    await consumeAuthRateLimit('loginIp', ['192.0.2.1']);
    await consumeAuthRateLimit('resendVerificationIp', ['192.0.2.1']);
    await consumeAuthRateLimit('forgotPasswordIp', ['192.0.2.1']);

    await consumeAuthRateLimit('loginEmail', ['estudiante@example.com']);
    await consumeAuthRateLimit('resendVerificationEmail', ['estudiante@example.com']);
    await consumeAuthRateLimit('forgotPasswordEmail', ['estudiante@example.com']);

    const keys = mocks.queryRaw.mock.calls.map((call) => call[1]);

    expect(new Set(keys).size).toBe(6);
  });

  it('mantiene un contador independiente para el restablecimiento de contraseña', async () => {
    const policies = [
      'loginIp',
      'registerIp',
      'verifyEmailIp',
      'refreshIp',
      'logoutIp',
      'resendVerificationIp',
      'forgotPasswordIp',
      'resetPasswordIp',
    ] as const;

    for (const policy of policies) {
      await consumeAuthRateLimit(policy, ['192.0.2.1']);
    }

    const keys = mocks.queryRaw.mock.calls.map((call) => call[1]);

    expect(mocks.queryRaw).toHaveBeenCalledTimes(policies.length);
    expect(new Set(keys).size).toBe(policies.length);
  });

  it('separa los contadores de restablecimiento según la IP', async () => {
    await consumeAuthRateLimit('resetPasswordIp', ['192.0.2.1']);
    await consumeAuthRateLimit('resetPasswordIp', ['192.0.2.2']);
    await consumeAuthRateLimit('resetPasswordIp', ['192.0.2.1']);

    const firstKey = mocks.queryRaw.mock.calls[0]?.[1];
    const secondKey = mocks.queryRaw.mock.calls[1]?.[1];
    const thirdKey = mocks.queryRaw.mock.calls[2]?.[1];

    expect(firstKey).toMatch(/^[0-9a-f]{64}$/);
    expect(secondKey).toMatch(/^[0-9a-f]{64}$/);

    expect(firstKey).not.toBe(secondKey);
    expect(firstKey).toBe(thirdKey);
  });

  it('rechaza identificadores adicionales en la política de restablecimiento', async () => {
    await expect(
      consumeAuthRateLimit('resetPasswordIp', ['192.0.2.1', 'otro-identificador']),
    ).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it('permite una solicitud que alcanza exactamente el límite', async () => {
    mocks.queryRaw.mockResolvedValue([
      {
        attempts: 10,
        retryAfterSeconds: 300,
      },
    ]);

    await expect(
      consumeAuthRateLimit('loginEmailIp', ['estudiante@example.com', '192.0.2.1']),
    ).resolves.toEqual({
      allowed: true,
    });
  });

  it('rechaza solicitudes por encima del límite e informa el tiempo restante', async () => {
    mocks.queryRaw.mockResolvedValue([
      {
        attempts: 11,
        retryAfterSeconds: 240,
      },
    ]);

    await expect(
      consumeAuthRateLimit('loginEmailIp', ['estudiante@example.com', '192.0.2.1']),
    ).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 240,
    });
  });

  it.each(['refreshIp', 'logoutIp'] as const)(
    'permite exactamente 100 solicitudes de %s dentro de la ventana',
    async (policy) => {
      mocks.queryRaw.mockResolvedValue([
        {
          attempts: 100,
          retryAfterSeconds: 300,
        },
      ]);

      await expect(consumeAuthRateLimit(policy, ['192.0.2.1'])).resolves.toEqual({
        allowed: true,
      });
    },
  );

  it.each(['refreshIp', 'logoutIp'] as const)('rechaza la solicitud 101 de %s', async (policy) => {
    mocks.queryRaw.mockResolvedValue([
      {
        attempts: 101,
        retryAfterSeconds: 240,
      },
    ]);

    await expect(consumeAuthRateLimit(policy, ['192.0.2.1'])).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 240,
    });
  });

  it.each([
    ['resendVerificationIp', ['192.0.2.1'], 20],
    ['resendVerificationEmail', ['estudiante@example.com'], 3],
    ['forgotPasswordIp', ['192.0.2.1'], 20],
    ['forgotPasswordEmail', ['estudiante@example.com'], 3],
    ['resetPasswordIp', ['192.0.2.1'], 20],
  ] as const)('permite exactamente el límite de %s', async (policy, identifiers, limit) => {
    mocks.queryRaw.mockResolvedValue([
      {
        attempts: limit,
        retryAfterSeconds: 300,
      },
    ]);

    await expect(consumeAuthRateLimit(policy, identifiers)).resolves.toEqual({
      allowed: true,
    });
  });

  it.each([
    ['resendVerificationIp', ['192.0.2.1'], 21],
    ['resendVerificationEmail', ['estudiante@example.com'], 4],
    ['forgotPasswordIp', ['192.0.2.1'], 21],
    ['forgotPasswordEmail', ['estudiante@example.com'], 4],
    ['resetPasswordIp', ['192.0.2.1'], 21],
  ] as const)(
    'rechaza solicitudes que superan la política %s',
    async (policy, identifiers, attempts) => {
      mocks.queryRaw.mockResolvedValue([
        {
          attempts,
          retryAfterSeconds: 240,
        },
      ]);

      await expect(consumeAuthRateLimit(policy, identifiers)).resolves.toEqual({
        allowed: false,
        retryAfterSeconds: 240,
      });
    },
  );

  it.each([undefined, 'incorrecto'])(
    'rechaza la operación si el secreto no está configurado correctamente',
    async (secret) => {
      vi.stubEnv('AUTH_RATE_LIMIT_SECRET', secret);

      await expect(consumeAuthRateLimit('loginIp', ['192.0.2.1'])).rejects.toMatchObject({
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
      });

      expect(mocks.queryRaw).not.toHaveBeenCalled();
    },
  );

  it('rechaza una cantidad incorrecta de identificadores', async () => {
    await expect(
      consumeAuthRateLimit('loginEmailIp', ['estudiante@example.com']),
    ).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it('rechaza identificadores vacíos sin consultar PostgreSQL', async () => {
    await expect(consumeAuthRateLimit('loginIp', [''])).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it('rechaza la operación cuando PostgreSQL no está disponible', async () => {
    mocks.queryRaw.mockRejectedValue(new Error('Database unavailable'));

    await expect(consumeAuthRateLimit('loginIp', ['192.0.2.1'])).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('rechaza una respuesta sin registros del contador', async () => {
    mocks.queryRaw.mockResolvedValue([]);

    await expect(consumeAuthRateLimit('loginIp', ['192.0.2.1'])).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('rechaza valores inesperados devueltos por PostgreSQL', async () => {
    mocks.queryRaw.mockResolvedValue([
      {
        attempts: 0,
        retryAfterSeconds: 900,
      },
    ]);

    await expect(consumeAuthRateLimit('loginIp', ['192.0.2.1'])).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });
});
