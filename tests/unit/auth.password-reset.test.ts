import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';

import { AuthError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  findResetToken: vi.fn(),
  transaction: vi.fn(),
  transactionCompleted: vi.fn(),
  lockUser: vi.fn(),
  createToken: vi.fn(),
  deleteTokens: vi.fn(),
  updateTokens: vi.fn(),
  updateUser: vi.fn(),
  revokeSessions: vi.fn(),
  hashPassword: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    user: {
      findUnique: mocks.findUser,
    },
    $transaction: mocks.transaction,
    passwordResetToken: {
      findUnique: mocks.findResetToken,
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

vi.mock('../../src/modules/auth/auth.password.js', () => ({
  hashPassword: mocks.hashPassword,
}));

import { requestPasswordReset, resetPassword } from '../../src/modules/auth/auth.password-reset.js';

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

describe('Restablecimiento transaccional de contraseña', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const expiresAt = new Date('2026-12-25T12:30:00Z');

  const token = 'a'.repeat(64);
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');

  const newPassword = 'NuevaClave2026!';
  const newPasswordHash = 'synthetic-new-password-hash';

  const eligibleUser = {
    id: 'user-1',
    email: 'estudiante@example.com',
    isActive: true,
    emailVerifiedAt: new Date('2026-12-21T12:00:00Z'),
    passwordHash: 'synthetic-previous-password-hash',
  };

  const candidate = {
    id: 'reset-1',
    userId: eligibleUser.id,
    expiresAt,
    usedAt: null,

    user: {
      isActive: eligibleUser.isActive,
      emailVerifiedAt: eligibleUser.emailVerifiedAt,
      passwordHash: eligibleUser.passwordHash,
    },
  };

  const invalidTokenError = {
    status: 400,
    code: 'INVALID_PASSWORD_RESET_TOKEN',
    message: 'El enlace de recuperación no es válido, ya fue utilizado o ha vencido.',
  };

  const transactionClient = {
    $queryRaw: mocks.lockUser,

    passwordResetToken: {
      updateMany: mocks.updateTokens,
    },

    user: {
      update: mocks.updateUser,
    },

    authSession: {
      updateMany: mocks.revokeSessions,
    },
  };

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(now.getTime());

    mocks.findResetToken.mockResolvedValue(candidate);

    mocks.hashPassword.mockResolvedValue(newPasswordHash);

    mocks.lockUser.mockResolvedValue([eligibleUser]);

    mocks.updateTokens.mockResolvedValue({
      count: 1,
    });

    mocks.updateUser.mockResolvedValue({
      id: eligibleUser.id,
    });

    mocks.revokeSessions.mockResolvedValue({
      count: 2,
    });

    mocks.transaction.mockImplementation(
      async (operation: (transaction: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);

        mocks.transactionCompleted(result);

        return result;
      },
    );

    mocks.sendEmail.mockResolvedValue(undefined);
  });

  it('restablece la contraseña, invalida enlaces y revoca sesiones en una sola transacción', async () => {
    mocks.updateTokens
      .mockResolvedValueOnce({
        count: 1,
      })
      .mockResolvedValueOnce({
        count: 3,
      });

    await expect(resetPassword(token, newPassword)).resolves.toBeUndefined();

    expect(mocks.findResetToken).toHaveBeenCalledExactlyOnceWith({
      where: {
        tokenHash,
      },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,

        user: {
          select: {
            isActive: true,
            emailVerifiedAt: true,
            passwordHash: true,
          },
        },
      },
    });

    expect(mocks.hashPassword).toHaveBeenCalledExactlyOnceWith(newPassword);

    expect(mocks.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      isolationLevel: 'ReadCommitted',
    });

    expect(mocks.lockUser).toHaveBeenCalledTimes(1);

    const lockCall = mocks.lockUser.mock.calls[0];
    const sql = lockCall[0].join(' ');

    expect(sql).toContain('FROM "public"."User"');
    expect(sql).toContain('WHERE "id" =');
    expect(sql).toContain('"email"');
    expect(sql).toContain('"isActive"');
    expect(sql).toContain('"emailVerifiedAt"');
    expect(sql).toContain('"passwordHash"');
    expect(sql).toContain('FOR UPDATE');

    expect(lockCall.slice(1)).toEqual([eligibleUser.id]);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);

    expect(mocks.updateTokens).toHaveBeenNthCalledWith(1, {
      where: {
        id: candidate.id,
        userId: eligibleUser.id,
        tokenHash,
        usedAt: null,
        expiresAt: {
          gt: now,
        },
      },
      data: {
        usedAt: now,
      },
    });

    expect(mocks.updateUser).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: eligibleUser.id,
      },
      data: {
        passwordHash: newPasswordHash,
      },
      select: {
        id: true,
      },
    });

    expect(mocks.updateTokens).toHaveBeenNthCalledWith(2, {
      where: {
        userId: eligibleUser.id,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    expect(mocks.revokeSessions).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: eligibleUser.id,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });

    expect(mocks.transactionCompleted).toHaveBeenCalledExactlyOnceWith(eligibleUser.email);

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    expect(mocks.createToken).not.toHaveBeenCalled();
    expect(mocks.deleteTokens).not.toHaveBeenCalled();

    expect(JSON.stringify(mocks.findResetToken.mock.calls)).not.toContain(token);
    expect(JSON.stringify(mocks.updateTokens.mock.calls)).not.toContain(token);
    expect(JSON.stringify(mocks.updateUser.mock.calls)).not.toContain(newPassword);
  });

  it('respeta el orden de validación, bloqueo, escrituras y notificación', async () => {
    await resetPassword(token, newPassword);

    const preliminaryLookup = mocks.findResetToken.mock.invocationCallOrder[0];
    const passwordHashing = mocks.hashPassword.mock.invocationCallOrder[0];
    const transactionStart = mocks.transaction.mock.invocationCallOrder[0];
    const userLock = mocks.lockUser.mock.invocationCallOrder[0];
    const tokenConsumption = mocks.updateTokens.mock.invocationCallOrder[0];
    const passwordUpdate = mocks.updateUser.mock.invocationCallOrder[0];
    const tokenInvalidation = mocks.updateTokens.mock.invocationCallOrder[1];
    const sessionRevocation = mocks.revokeSessions.mock.invocationCallOrder[0];
    const transactionCompletion = mocks.transactionCompleted.mock.invocationCallOrder[0];
    const notification = mocks.sendEmail.mock.invocationCallOrder[0];

    expect(preliminaryLookup).toBeLessThan(passwordHashing);
    expect(passwordHashing).toBeLessThan(transactionStart);
    expect(transactionStart).toBeLessThan(userLock);
    expect(userLock).toBeLessThan(tokenConsumption);
    expect(tokenConsumption).toBeLessThan(passwordUpdate);
    expect(passwordUpdate).toBeLessThan(tokenInvalidation);
    expect(tokenInvalidation).toBeLessThan(sessionRevocation);
    expect(sessionRevocation).toBeLessThan(transactionCompletion);
    expect(transactionCompletion).toBeLessThan(notification);
  });

  it('espera a que termine Argon2id antes de abrir la transacción', async () => {
    let finishHashing!: (hash: string) => void;
    let notifyHashingStarted!: () => void;

    const hashingStarted = new Promise<void>((resolve) => {
      notifyHashingStarted = resolve;
    });

    const hashingResult = new Promise<string>((resolve) => {
      finishHashing = resolve;
    });

    mocks.hashPassword.mockImplementationOnce(() => {
      notifyHashingStarted();

      return hashingResult;
    });

    const reset = resetPassword(token, newPassword);

    await hashingStarted;

    expect(mocks.findResetToken).toHaveBeenCalledTimes(1);
    expect(mocks.hashPassword).toHaveBeenCalledTimes(1);

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();

    finishHashing(newPasswordHash);

    await expect(reset).resolves.toBeUndefined();

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ausente', undefined],
    ['nulo', null],
    ['no textual', 123],
    ['vacío', ''],
    ['demasiado corto', 'a'.repeat(63)],
    ['demasiado largo', 'a'.repeat(65)],
    ['con caracteres no hexadecimales', 'g'.repeat(64)],
    ['con mayúsculas', 'A'.repeat(64)],
  ] as const)('rechaza un token %s antes de consultar PostgreSQL', async (_scenario, input) => {
    const result = resetPassword(input, newPassword);

    await expect(result).rejects.toBeInstanceOf(AuthError);
    await expect(result).rejects.toMatchObject(invalidTokenError);

    expect(mocks.findResetToken).not.toHaveBeenCalled();
    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['inexistente', null],
    [
      'utilizado',
      {
        ...candidate,
        usedAt: new Date('2026-12-25T11:59:00Z'),
      },
    ],
    [
      'vencido',
      {
        ...candidate,
        expiresAt: new Date('2026-12-25T11:59:59Z'),
      },
    ],
    [
      'exactamente en su vencimiento',
      {
        ...candidate,
        expiresAt: now,
      },
    ],
  ] as const)('rechaza un token %s antes de calcular Argon2id', async (_scenario, resetToken) => {
    mocks.findResetToken.mockResolvedValue(resetToken);

    const result = resetPassword(token, newPassword);

    await expect(result).rejects.toBeInstanceOf(AuthError);
    await expect(result).rejects.toMatchObject(invalidTokenError);

    expect(mocks.findResetToken).toHaveBeenCalledTimes(1);
    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['inactiva', { isActive: false }],
    ['sin correo verificado', { emailVerifiedAt: null }],
    ['sin contraseña local', { passwordHash: null }],
    ['con hash vacío', { passwordHash: '' }],
  ] as const)(
    'rechaza una cuenta %s durante la validación preliminar',
    async (_scenario, changes) => {
      mocks.findResetToken.mockResolvedValue({
        ...candidate,
        user: {
          ...candidate.user,
          ...changes,
        },
      });

      await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

      expect(mocks.hashPassword).not.toHaveBeenCalled();
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.updateTokens).not.toHaveBeenCalled();
      expect(mocks.updateUser).not.toHaveBeenCalled();
      expect(mocks.revokeSessions).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['ausente', undefined],
    ['vacía', ''],
    ['de 14 caracteres', 'a'.repeat(14)],
    ['de 14 puntos de código Unicode', '😀'.repeat(14)],
    ['de 129 puntos de código', '😀'.repeat(129)],
    ['excluida', 'StudelyxWallet2026'],
    ['Unicode malformada', newPassword + '\ud800'],
  ] as const)('rechaza una nueva contraseña %s sin consumir el token', async (_scenario, input) => {
    await expect(resetPassword(token, input)).rejects.toBeInstanceOf(ZodError);

    expect(mocks.findResetToken).not.toHaveBeenCalled();
    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['15 caracteres', 'NuevaClave2026!'],
    ['128 puntos de código Unicode', '😀'.repeat(128)],
    ['72 bytes UTF-8', 'á'.repeat(36)],
    ['espacios iniciales y finales', ' frase de prueba '],
    ['Unicode descompuesto', 'Cafe\u0301 en la terraza'],
  ] as const)('entrega en NFC una nueva contraseña con %s', async (_scenario, password) => {
    await expect(resetPassword(token, password)).resolves.toBeUndefined();

    expect(mocks.hashPassword).toHaveBeenCalledExactlyOnceWith(password.normalize('NFC'));

    expect(mocks.updateUser).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: eligibleUser.id,
      },
      data: {
        passwordHash: newPasswordHash,
      },
      select: {
        id: true,
      },
    });

    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
  });

  it('rechaza la operación si la cuenta desapareció antes de adquirir el bloqueo', async () => {
    mocks.lockUser.mockResolvedValue([]);

    await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

    expect(mocks.hashPassword).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lockUser).toHaveBeenCalledTimes(1);

    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['inactiva', { isActive: false }],
    ['sin correo verificado', { emailVerifiedAt: null }],
    ['sin contraseña local', { passwordHash: null }],
    ['con hash vacío', { passwordHash: '' }],
  ] as const)(
    'revalida bajo bloqueo una cuenta que pasó a estar %s',
    async (_scenario, changes) => {
      mocks.lockUser.mockResolvedValue([
        {
          ...eligibleUser,
          ...changes,
        },
      ]);

      await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

      expect(mocks.hashPassword).toHaveBeenCalledTimes(1);
      expect(mocks.lockUser).toHaveBeenCalledTimes(1);

      expect(mocks.updateTokens).not.toHaveBeenCalled();
      expect(mocks.updateUser).not.toHaveBeenCalled();
      expect(mocks.revokeSessions).not.toHaveBeenCalled();
      expect(mocks.transactionCompleted).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    },
  );

  it('rechaza un token consumido o invalidado por otra transacción', async () => {
    mocks.updateTokens.mockResolvedValueOnce({
      count: 0,
    });

    await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

    expect(mocks.lockUser).toHaveBeenCalledTimes(1);
    expect(mocks.updateTokens).toHaveBeenCalledTimes(1);

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('rechaza un resultado inesperado con más de un token consumido', async () => {
    mocks.updateTokens.mockResolvedValueOnce({
      count: 2,
    });

    await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(1);
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('vuelve a comprobar el vencimiento después de adquirir el bloqueo', async () => {
    const afterWaiting = new Date('2026-12-25T12:30:00Z');

    mocks.lockUser.mockImplementationOnce(async () => {
      vi.mocked(Date.now).mockReturnValue(afterWaiting.getTime());

      return [eligibleUser];
    });

    mocks.updateTokens.mockResolvedValueOnce({
      count: 0,
    });

    await expect(resetPassword(token, newPassword)).rejects.toMatchObject(invalidTokenError);

    expect(mocks.hashPassword).toHaveBeenCalledTimes(1);

    expect(mocks.updateTokens).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: candidate.id,
        userId: eligibleUser.id,
        tokenHash,
        usedAt: null,
        expiresAt: {
          gt: afterWaiting,
        },
      },
      data: {
        usedAt: afterWaiting,
      },
    });

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('permite el cambio cuando no existen otros enlaces ni sesiones pendientes', async () => {
    mocks.updateTokens
      .mockResolvedValueOnce({
        count: 1,
      })
      .mockResolvedValueOnce({
        count: 0,
      });

    mocks.revokeSessions.mockResolvedValueOnce({
      count: 0,
    });

    await expect(resetPassword(token, newPassword)).resolves.toBeUndefined();

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).toHaveBeenCalledTimes(1);
    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('propaga un fallo de consulta preliminar sin calcular Argon2id', async () => {
    const error = new Error('Error simulado de consulta');

    mocks.findResetToken.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.hashPassword).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('propaga un fallo de Argon2id sin abrir la transacción', async () => {
    const error = new Error('Error simulado de hashing');

    mocks.hashPassword.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.lockUser).not.toHaveBeenCalled();
    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('propaga un fallo de bloqueo sin modificar credenciales ni sesiones', async () => {
    const error = new Error('Error simulado de bloqueo');

    mocks.lockUser.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('no completa la transacción si falla el consumo del token', async () => {
    const error = new Error('Error simulado al consumir el token');

    mocks.updateTokens.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(1);
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('no completa la transacción si falla la actualización de contraseña', async () => {
    const error = new Error('Error simulado al actualizar la contraseña');

    mocks.updateUser.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(1);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('no completa la transacción si falla la invalidación de enlaces pendientes', async () => {
    const error = new Error('Error simulado al invalidar enlaces');

    mocks.updateTokens
      .mockResolvedValueOnce({
        count: 1,
      })
      .mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).not.toHaveBeenCalled();
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('no completa la transacción si falla la revocación de sesiones', async () => {
    const error = new Error('Error simulado al revocar sesiones');

    mocks.revokeSessions.mockRejectedValueOnce(error);

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).toHaveBeenCalledTimes(1);
    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('no envía la notificación si falla la confirmación de la transacción', async () => {
    const error = new Error('Error simulado al confirmar la transacción');

    mocks.transaction.mockImplementationOnce(
      async (operation: (transaction: typeof transactionClient) => Promise<unknown>) => {
        await operation(transactionClient);

        throw error;
      },
    );

    await expect(resetPassword(token, newPassword)).rejects.toBe(error);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).toHaveBeenCalledTimes(1);

    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('espera la confirmación de la transacción antes de enviar la notificación', async () => {
    let finishCommit!: () => void;
    let notifyWritesCompleted!: () => void;

    const writesCompleted = new Promise<void>((resolve) => {
      notifyWritesCompleted = resolve;
    });

    const commit = new Promise<void>((resolve) => {
      finishCommit = resolve;
    });

    mocks.transaction.mockImplementationOnce(
      async (operation: (transaction: typeof transactionClient) => Promise<unknown>) => {
        const result = await operation(transactionClient);

        notifyWritesCompleted();

        await commit;

        mocks.transactionCompleted(result);

        return result;
      },
    );

    const reset = resetPassword(token, newPassword);

    await writesCompleted;

    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).toHaveBeenCalledTimes(1);

    expect(mocks.transactionCompleted).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();

    finishCommit();

    await expect(reset).resolves.toBeUndefined();

    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('envía una notificación de cambio sin incluir credenciales ni enlaces', async () => {
    await expect(resetPassword(token, newPassword)).resolves.toBeUndefined();

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    const message = mocks.sendEmail.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
    };

    expect(message.to).toBe(eligibleUser.email);
    expect(message.subject).toBe('Tu contraseña de Studelyx fue cambiada');

    expect(message.text).toContain('fue cambiada correctamente');
    expect(message.text).toContain('se cerraron las sesiones anteriores');

    const serializedMessage = JSON.stringify(message);

    expect(serializedMessage).not.toContain(token);
    expect(serializedMessage).not.toContain(tokenHash);
    expect(serializedMessage).not.toContain(newPassword);
    expect(serializedMessage).not.toContain(newPasswordHash);
    expect(serializedMessage).not.toContain(eligibleUser.passwordHash);

    expect(message.text).not.toContain('/reset-password');
    expect(message.text).not.toContain('token=');
  });

  it('conserva el cambio confirmado cuando falla la notificación de correo', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});

    mocks.sendEmail.mockRejectedValueOnce(
      new Error(`Error simulado ${token} ${newPassword} ${newPasswordHash}`),
    );

    await expect(resetPassword(token, newPassword)).resolves.toBeUndefined();

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transactionCompleted).toHaveBeenCalledTimes(1);

    expect(mocks.updateTokens).toHaveBeenCalledTimes(2);
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
    expect(mocks.revokeSessions).toHaveBeenCalledTimes(1);

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.deleteTokens).not.toHaveBeenCalled();

    expect(errorLog).toHaveBeenCalledExactlyOnceWith(
      'No se pudo enviar la notificación de cambio de contraseña.',
    );

    const logs = JSON.stringify(errorLog.mock.calls);

    expect(logs).not.toContain(token);
    expect(logs).not.toContain(tokenHash);
    expect(logs).not.toContain(newPassword);
    expect(logs).not.toContain(newPasswordHash);
    expect(logs).not.toContain(eligibleUser.passwordHash);
  });
});
