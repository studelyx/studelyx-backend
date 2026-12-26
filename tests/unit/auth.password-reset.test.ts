import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  transaction: vi.fn(),
  lockUser: vi.fn(),
  createToken: vi.fn(),
  deleteTokens: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    user: {
      findUnique: mocks.findUser,
    },
    $transaction: mocks.transaction,
    passwordResetToken: {
      deleteMany: mocks.deleteTokens,
    },
  },
}));

vi.mock('../../src/config/env.js', () => ({
  env: {
    FRONTEND_URL: 'http://localhost:5173',
  },
}));

vi.mock('../../src/services/email.service.js', () => ({
  sendEmail: mocks.sendEmail,
}));

import { requestPasswordReset } from '../../src/modules/auth/auth.password-reset.js';

describe('Servicio de recuperación de contraseña', () => {
  const email = 'estudiante@example.com';

  const now = new Date('2026-12-25T12:00:00Z');

  const eligibleUser = {
    id: 'user-1',
    email,
    isActive: true,
    emailVerifiedAt: new Date('2026-12-21T12:00:00Z'),
    passwordHash: 'synthetic-password-hash',
  };

  const transactionClient = {
    $queryRaw: mocks.lockUser,
    passwordResetToken: {
      create: mocks.createToken,
    },
  };

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(now.getTime());

    mocks.findUser.mockResolvedValue(eligibleUser);

    mocks.lockUser.mockResolvedValue([
      {
        id: eligibleUser.id,
      },
    ]);

    mocks.transaction.mockImplementation(
      async (operation: (transaction: typeof transactionClient) => Promise<unknown>) =>
        operation(transactionClient),
    );

    mocks.createToken.mockResolvedValue({
      id: 'reset-1',
    });

    mocks.deleteTokens.mockResolvedValue({
      count: 1,
    });

    mocks.sendEmail.mockResolvedValue(undefined);
  });

  it('genera un enlace de recuperación y almacena solamente el hash durante 30 minutos', async () => {
    mocks.transaction.mockImplementationOnce(
      async (operation: (transaction: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);

        // El envío debe realizarse después de completar la transacción.
        expect(mocks.sendEmail).not.toHaveBeenCalled();

        return result;
      },
    );

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.findUser).toHaveBeenCalledExactlyOnceWith({
      where: {
        email,
      },
      select: {
        id: true,
        email: true,
        isActive: true,
        emailVerifiedAt: true,
        passwordHash: true,
      },
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lockUser).toHaveBeenCalledTimes(1);

    const lockParameters = mocks.lockUser.mock.calls[0]?.slice(1);

    expect(lockParameters).toEqual([eligibleUser.id, email]);

    expect(mocks.createToken).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    expect(mocks.lockUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createToken.mock.invocationCallOrder[0],
    );

    const message = mocks.sendEmail.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
    };

    expect(message.to).toBe(email);
    expect(message.subject).toBe('Restablece tu contraseña en Studelyx');

    const link = message.text
      .split('\n')
      .find((line) => line.startsWith('http://localhost:5173/reset-password?'));

    if (!link) {
      throw new Error('El correo no contiene un enlace de recuperación.');
    }

    const resetUrl = new URL(link);

    expect(resetUrl.origin).toBe('http://localhost:5173');
    expect(resetUrl.pathname).toBe('/reset-password');

    const token = resetUrl.searchParams.get('token');

    if (!token) {
      throw new Error('El enlace no contiene un token.');
    }

    expect(token).toMatch(/^[0-9a-f]{64}$/);

    const expectedHash = createHash('sha256').update(token, 'utf8').digest('hex');

    expect(mocks.createToken).toHaveBeenCalledExactlyOnceWith({
      data: {
        userId: eligibleUser.id,
        tokenHash: expectedHash,
        expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
      },
      select: {
        id: true,
      },
    });

    expect(JSON.stringify(mocks.createToken.mock.calls)).not.toContain(token);
    expect(message.text).not.toContain(eligibleUser.passwordHash);
    expect(mocks.deleteTokens).not.toHaveBeenCalled();
  });

  it.each([
    ['inexistente', null],
    [
      'inactiva',
      {
        ...eligibleUser,
        isActive: false,
      },
    ],
    [
      'sin correo verificado',
      {
        ...eligibleUser,
        emailVerifiedAt: null,
      },
    ],
    [
      'sin contraseña local',
      {
        ...eligibleUser,
        passwordHash: null,
      },
    ],
  ] as const)('no genera tokens ni envía correos para una cuenta %s', async (_scenario, user) => {
    mocks.findUser.mockResolvedValue(user);

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.findUser).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(mocks.createToken).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();
  });

  it('no genera un token si la cuenta deja de ser elegible antes de adquirir el bloqueo', async () => {
    mocks.lockUser.mockResolvedValue([]);

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lockUser).toHaveBeenCalledTimes(1);
    expect(mocks.createToken).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();
  });

  it('propaga un fallo inesperado de la consulta inicial', async () => {
    const error = new Error('Database unavailable');

    mocks.findUser.mockRejectedValueOnce(error);

    await expect(requestPasswordReset(email)).rejects.toBe(error);

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.createToken).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();
  });

  it('mantiene una respuesta genérica si no puede bloquear la cuenta', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.lockUser.mockRejectedValueOnce(new Error('Lock unavailable'));

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.createToken).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();

    expect(console.error).toHaveBeenCalledWith(
      'No se pudo preparar la recuperación de contraseña.',
    );
  });

  it('no envía un correo cuando falla la persistencia del token', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.createToken.mockRejectedValueOnce(new Error('Token creation failed'));

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.createToken).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();

    expect(console.error).toHaveBeenCalledWith(
      'No se pudo preparar la recuperación de contraseña.',
    );
  });

  it('retira únicamente el token afectado cuando falla el envío del correo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.sendEmail.mockRejectedValueOnce(new Error('SES unavailable'));

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.createToken).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    expect(mocks.deleteTokens).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'reset-1',
        usedAt: null,
      },
    });

    expect(console.error).toHaveBeenCalledWith('No se pudo completar el envío de recuperación.');
  });

  it('mantiene la respuesta genérica cuando tampoco puede retirar el token fallido', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.sendEmail.mockRejectedValueOnce(new Error('SES unavailable'));

    mocks.deleteTokens.mockRejectedValueOnce(new Error('Database unavailable'));

    await expect(requestPasswordReset(email)).resolves.toBeUndefined();

    expect(mocks.deleteTokens).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'reset-1',
        usedAt: null,
      },
    });

    expect(console.error).toHaveBeenCalledWith(
      'No se pudo retirar un token de recuperación tras un fallo de envío.',
    );

    expect(console.error).toHaveBeenCalledWith('No se pudo completar el envío de recuperación.');
  });

  it('genera tokens independientes sin eliminar enlaces anteriores', async () => {
    mocks.createToken
      .mockResolvedValueOnce({
        id: 'reset-1',
      })
      .mockResolvedValueOnce({
        id: 'reset-2',
      });

    await requestPasswordReset(email);
    await requestPasswordReset(email);

    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.createToken).toHaveBeenCalledTimes(2);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);

    const firstHash = mocks.createToken.mock.calls[0]?.[0].data.tokenHash;

    const secondHash = mocks.createToken.mock.calls[1]?.[0].data.tokenHash;

    expect(firstHash).toMatch(/^[0-9a-f]{64}$/);
    expect(secondHash).toMatch(/^[0-9a-f]{64}$/);

    expect(firstHash).not.toBe(secondHash);

    expect(mocks.deleteTokens).not.toHaveBeenCalled();
  });
});
