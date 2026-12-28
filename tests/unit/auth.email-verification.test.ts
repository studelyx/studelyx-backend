import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  createVerification: vi.fn(),
  deleteVerification: vi.fn(),
  sendEmail: vi.fn(),
  transaction: vi.fn(),
  lockUser: vi.fn(),
  commit: vi.fn(),
  findVerification: vi.fn(),
  consumeVerification: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('../../src/config/env.js', () => ({
  env: {
    FRONTEND_URL: 'http://localhost:5173',
  },
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    user: {
      findUnique: mocks.findUser,
    },
    emailVerificationToken: {
      deleteMany: mocks.deleteVerification,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock('../../src/services/email.service.js', () => ({
  sendEmail: mocks.sendEmail,
}));

import {
  resendEmailVerification,
  sendEmailVerification,
  verifyEmail,
} from '../../src/modules/auth/auth.email-verification.js';

const now = new Date('2026-12-25T08:00:00Z');
const expiresAt = new Date('2026-12-25T08:30:00Z');

const userId = 'user-1';
const email = 'estudiante@example.com';
const validToken = 'a'.repeat(64);

function pendingUser() {
  return {
    id: userId,
    email,
    isActive: true,
    emailVerifiedAt: null,
  };
}

function validVerification() {
  return {
    id: 'verification-1',
    userId,
    expiresAt,
    usedAt: null,
  };
}

function expectUserLock() {
  expect(mocks.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
    isolationLevel: 'ReadCommitted',
  });
  expect(mocks.lockUser).toHaveBeenCalledTimes(1);
  const [sql, id] = mocks.lockUser.mock.calls[0]!;
  expect(sql.join('?').replace(/\s+/g, ' ').trim()).toBe(
    'SELECT "id", "email", "isActive", "emailVerifiedAt" FROM "public"."User" WHERE "id" = ? FOR UPDATE',
  );
  expect(id).toBe(userId);
}

describe('Verificación de correo electrónico', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);

    mocks.findUser.mockResolvedValue(pendingUser());

    mocks.createVerification.mockResolvedValue({
      id: 'verification-1',
    });

    mocks.deleteVerification.mockResolvedValue({
      count: 1,
    });

    mocks.sendEmail.mockResolvedValue(undefined);

    mocks.findVerification.mockResolvedValue(validVerification());

    mocks.consumeVerification.mockResolvedValue({
      count: 1,
    });

    mocks.updateUser.mockResolvedValue({
      count: 1,
    });

    mocks.lockUser.mockResolvedValue([pendingUser()]);
    mocks.commit.mockResolvedValue(undefined);

    const transaction = {
      $queryRaw: mocks.lockUser,
      emailVerificationToken: {
        create: mocks.createVerification,
        findUnique: mocks.findVerification,
        updateMany: mocks.consumeVerification,
      },
      user: {
        updateMany: mocks.updateUser,
      },
    };

    mocks.transaction.mockImplementation(
      async (callback: (client: typeof transaction) => Promise<unknown>) => {
        const result = await callback(transaction);
        await mocks.commit();
        return result;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('Emisión y reenvío de enlaces', () => {
    it('genera un token, almacena solo su hash y confirma el envío', async () => {
      await expect(sendEmailVerification(userId)).resolves.toBe(true);

      expect(mocks.findUser).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: userId,
        },
        select: {
          id: true,
          email: true,
          isActive: true,
          emailVerifiedAt: true,
        },
      });

      expectUserLock();
      expect(mocks.lockUser).toHaveBeenCalledBefore(mocks.createVerification);
      expect(mocks.createVerification).toHaveBeenCalledBefore(mocks.commit);
      expect(mocks.commit).toHaveBeenCalledBefore(mocks.sendEmail);

      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

      const message = mocks.sendEmail.mock.calls[0]?.[0];

      expect(message.to).toBe(email);
      expect(message.subject).toBe('Confirma tu correo en Studelyx');

      const link = String(message.text)
        .split('\n')
        .find((line) => line.startsWith('http://localhost:5173/verify-email'));

      expect(link).toBeDefined();

      const url = new URL(link!);
      const token = url.searchParams.get('token');

      expect(url.origin).toBe('http://localhost:5173');
      expect(url.pathname).toBe('/verify-email');
      expect(token).toMatch(/^[a-f0-9]{64}$/);

      expect(mocks.createVerification).toHaveBeenCalledExactlyOnceWith({
        data: {
          userId,
          tokenHash: hashOpaqueToken(token),
          expiresAt,
        },
        select: {
          id: true,
        },
      });

      expect(JSON.stringify(mocks.createVerification.mock.calls[0]?.[0])).not.toContain(token);

      expect(mocks.createVerification.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.sendEmail.mock.invocationCallOrder[0],
      );

      expect(mocks.deleteVerification).not.toHaveBeenCalled();
    });

    it('permite reenviar el enlace buscando al usuario por correo', async () => {
      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.findUser).toHaveBeenCalledExactlyOnceWith({
        where: {
          email,
        },
        select: {
          id: true,
          email: true,
          isActive: true,
          emailVerifiedAt: true,
        },
      });

      expectUserLock();
      expect(mocks.lockUser).toHaveBeenCalledBefore(mocks.createVerification);
      expect(mocks.commit).toHaveBeenCalledBefore(mocks.sendEmail);
      expect(mocks.consumeVerification).not.toHaveBeenCalled();
      expect(mocks.createVerification).toHaveBeenCalledTimes(1);

      expect(mocks.sendEmail).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          to: email,
        }),
      );

      expect(mocks.deleteVerification).not.toHaveBeenCalled();
    });

    it.each([
      ['usuario inexistente', null],
      [
        'cuenta inactiva',
        {
          ...pendingUser(),
          isActive: false,
        },
      ],
      [
        'correo previamente verificado',
        {
          ...pendingUser(),
          emailVerifiedAt: new Date('2026-12-24T08:00:00Z'),
        },
      ],
    ] as const)('no emite tokens ni correos para %s', async (_description, user) => {
      mocks.findUser.mockResolvedValue(user);

      await expect(sendEmailVerification(userId)).resolves.toBe(false);
      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.findUser).toHaveBeenCalledTimes(2);
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.createVerification).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
      expect(mocks.deleteVerification).not.toHaveBeenCalled();
    });

    it('retira únicamente el token nuevo si falla el envío inicial', async () => {
      mocks.sendEmail.mockRejectedValue(new Error('Error simulado de SES'));

      await expect(sendEmailVerification(userId)).rejects.toMatchObject({
        status: 503,
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
      });

      expect(mocks.deleteVerification).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'verification-1',
          usedAt: null,
        },
      });
    });

    it('conserva una respuesta genérica si falla el reenvío', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.sendEmail.mockRejectedValue(new Error('Información interna del proveedor'));

      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.deleteVerification).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'verification-1',
          usedAt: null,
        },
      });

      expect(console.error).toHaveBeenCalledWith(
        'No se pudo completar el reenvío de verificación.',
      );
    });

    it('maneja el fallo de limpieza sin revelar el resultado del reenvío', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.sendEmail.mockRejectedValue(new Error('Fallo simulado de envío'));
      mocks.deleteVerification.mockRejectedValue(new Error('Fallo simulado de limpieza'));

      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith(
        'No se pudo retirar un token de verificación tras un fallo de envío.',
      );

      expect(console.error).toHaveBeenCalledWith(
        'No se pudo completar el reenvío de verificación.',
      );
    });

    it('no envía un correo cuando falla la persistencia del token de reenvío', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      mocks.createVerification.mockRejectedValue(new Error('Error simulado de persistencia'));

      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.sendEmail).not.toHaveBeenCalled();
      expect(mocks.deleteVerification).not.toHaveBeenCalled();

      expect(console.error).toHaveBeenCalledWith(
        'No se pudo completar el reenvío de verificación.',
      );
    });

    it('propaga un fallo de la consulta inicial sin intentar enviar un correo', async () => {
      mocks.findUser.mockRejectedValue(new Error('Error simulado de PostgreSQL'));

      await expect(resendEmailVerification(email)).rejects.toThrow('Error simulado de PostgreSQL');

      expect(mocks.createVerification).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });

    it('omite la emisión inicial si la cuenta se desactiva durante la espera', async () => {
      mocks.lockUser.mockResolvedValueOnce([{ ...pendingUser(), isActive: false }]);

      await expect(sendEmailVerification(userId)).resolves.toBe(false);

      expect(mocks.createVerification).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });

    it('mantiene el reenvío genérico si el correo ya fue verificado bajo bloqueo', async () => {
      mocks.lockUser.mockResolvedValueOnce([{ ...pendingUser(), emailVerifiedAt: now }]);

      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.createVerification).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });

    it('no emite un enlace si el correo consultado ya no coincide', async () => {
      mocks.lockUser.mockResolvedValueOnce([{ ...pendingUser(), email: 'otro@example.com' }]);

      await expect(resendEmailVerification(email)).resolves.toBeUndefined();

      expect(mocks.createVerification).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });

    it('propaga el fallo de preparación inicial sin enviar ni retirar enlaces', async () => {
      const error = new Error('Fallo de creación');
      mocks.createVerification.mockRejectedValueOnce(error);

      await expect(sendEmailVerification(userId)).rejects.toBe(error);

      expect(mocks.commit).not.toHaveBeenCalled();
      expect(mocks.sendEmail).not.toHaveBeenCalled();
      expect(mocks.deleteVerification).not.toHaveBeenCalled();
    });

    it('no envía ni retira el enlace si falla el commit de emisión', async () => {
      const error = new Error('Fallo de commit');
      mocks.commit.mockRejectedValueOnce(error);

      await expect(sendEmailVerification(userId)).rejects.toBe(error);

      expect(mocks.createVerification).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail).not.toHaveBeenCalled();
      expect(mocks.deleteVerification).not.toHaveBeenCalled();
    });
  });

  describe('Consumo del token de verificación', () => {
    it('consume el token y verifica al usuario dentro de una transacción', async () => {
      mocks.consumeVerification
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      await expect(verifyEmail(validToken)).resolves.toBeUndefined();

      expectUserLock();
      expect(mocks.commit).toHaveBeenCalledTimes(1);
      expect(mocks.findVerification).toHaveBeenCalledBefore(mocks.lockUser);
      expect(mocks.lockUser).toHaveBeenCalledBefore(mocks.consumeVerification);

      expect(mocks.findVerification).toHaveBeenCalledExactlyOnceWith({
        where: {
          tokenHash: hashOpaqueToken(validToken),
        },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      expect(mocks.consumeVerification).toHaveBeenCalledTimes(2);
      expect(mocks.consumeVerification).toHaveBeenNthCalledWith(1, {
        where: {
          id: 'verification-1',
          userId,
          tokenHash: hashOpaqueToken(validToken),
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
          id: userId,
          isActive: true,
          emailVerifiedAt: null,
        },
        data: {
          emailVerifiedAt: now,
        },
      });

      expect(mocks.consumeVerification.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.updateUser.mock.invocationCallOrder[0],
      );
    });

    it.each([undefined, null, 'token-invalido', 'a'.repeat(63)])(
      'rechaza un token malformado sin consultar PostgreSQL',
      async (token) => {
        await expect(verifyEmail(token)).rejects.toMatchObject({
          status: 400,
          code: 'INVALID_VERIFICATION_TOKEN',
        });

        expect(mocks.transaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['inexistente', null],
      [
        'consumido',
        {
          ...validVerification(),
          usedAt: new Date('2026-12-25T07:59:00Z'),
        },
      ],
      [
        'vencido',
        {
          ...validVerification(),
          expiresAt: now,
        },
      ],
    ] as const)('rechaza un token %s', async (_description, verification) => {
      mocks.findVerification.mockResolvedValue(verification);

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.lockUser).not.toHaveBeenCalled();
      expect(mocks.consumeVerification).not.toHaveBeenCalled();
      expect(mocks.updateUser).not.toHaveBeenCalled();
    });

    it('rechaza el token cuando otra solicitud ya lo consumió', async () => {
      mocks.consumeVerification.mockResolvedValue({
        count: 0,
      });

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.updateUser).not.toHaveBeenCalled();
    });

    it('rechaza la verificación si la cuenta ya no cumple las condiciones', async () => {
      mocks.updateUser.mockResolvedValue({
        count: 0,
      });

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.consumeVerification).toHaveBeenCalledTimes(1);
      expect(mocks.updateUser).toHaveBeenCalledTimes(1);
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it.each([
      { name: 'inexistente', rows: [] },
      { name: 'inactiva', rows: [{ ...pendingUser(), isActive: false }] },
      { name: 'ya verificada', rows: [{ ...pendingUser(), emailVerifiedAt: now }] },
    ])('rechaza una cuenta $name bajo bloqueo antes de consumir', async ({ rows }) => {
      mocks.lockUser.mockResolvedValueOnce(rows);

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.consumeVerification).not.toHaveBeenCalled();
      expect(mocks.updateUser).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it('rechaza un enlace que vence mientras espera el bloqueo del usuario', async () => {
      mocks.lockUser.mockImplementationOnce(async () => {
        vi.setSystemTime(expiresAt);
        return [pendingUser()];
      });

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.consumeVerification).not.toHaveBeenCalled();
      expect(mocks.updateUser).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it('rechaza la operación si el enlace vence durante la última escritura', async () => {
      mocks.consumeVerification
        .mockResolvedValueOnce({ count: 1 })
        .mockImplementationOnce(async () => {
          vi.setSystemTime(expiresAt);
          return { count: 0 };
        });

      await expect(verifyEmail(validToken)).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_VERIFICATION_TOKEN',
      });

      expect(mocks.updateUser).toHaveBeenCalledTimes(1);
      expect(mocks.consumeVerification).toHaveBeenCalledTimes(2);
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it('invalida solo los enlaces pendientes del usuario después de verificarlo', async () => {
      const lockedAt = new Date(now.getTime() + 1000);
      mocks.lockUser.mockImplementationOnce(async () => {
        vi.setSystemTime(lockedAt);
        return [pendingUser()];
      });
      mocks.consumeVerification
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 2 });

      await expect(verifyEmail(validToken)).resolves.toBeUndefined();

      const consumption = mocks.consumeVerification.mock.calls[0]![0];
      const usedAt = consumption.data.usedAt;
      expect(usedAt).toEqual(lockedAt);
      expect(consumption.where.expiresAt.gt).toBe(usedAt);
      expect(mocks.updateUser.mock.calls[0]![0].data.emailVerifiedAt).toBe(usedAt);
      expect(mocks.consumeVerification.mock.calls[1]![0].data.usedAt).toBe(usedAt);
      expect(mocks.consumeVerification).toHaveBeenNthCalledWith(2, {
        where: { userId, usedAt: null },
        data: { usedAt: lockedAt },
      });
      expect(mocks.updateUser.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.consumeVerification.mock.invocationCallOrder[1]!,
      );
      expect(mocks.consumeVerification.mock.invocationCallOrder[1]).toBeLessThan(
        mocks.commit.mock.invocationCallOrder[0]!,
      );
    });

    it('propaga un fallo de consumo sin verificar al usuario', async () => {
      const error = new Error('Fallo de consumo');
      mocks.consumeVerification.mockRejectedValueOnce(error);

      await expect(verifyEmail(validToken)).rejects.toBe(error);

      expect(mocks.updateUser).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it('propaga un fallo de actualización sin invalidar los demás enlaces', async () => {
      const error = new Error('Fallo de actualización');
      mocks.updateUser.mockRejectedValueOnce(error);

      await expect(verifyEmail(validToken)).rejects.toBe(error);

      expect(mocks.consumeVerification).toHaveBeenCalledTimes(1);
      expect(mocks.commit).not.toHaveBeenCalled();
    });

    it('propaga un fallo de invalidación de los demás enlaces sin confirmar', async () => {
      const error = new Error('Fallo de invalidación');
      mocks.consumeVerification.mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(error);

      await expect(verifyEmail(validToken)).rejects.toBe(error);

      expect(mocks.updateUser).toHaveBeenCalledTimes(1);
      expect(mocks.commit).not.toHaveBeenCalled();
    });
  });
});
