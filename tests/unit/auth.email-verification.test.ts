import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  createVerification: vi.fn(),
  deleteVerification: vi.fn(),
  sendEmail: vi.fn(),
  transaction: vi.fn(),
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
      create: mocks.createVerification,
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

    const transaction = {
      emailVerificationToken: {
        findUnique: mocks.findVerification,
        updateMany: mocks.consumeVerification,
      },
      user: {
        updateMany: mocks.updateUser,
      },
    };

    mocks.transaction.mockImplementation(
      async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction),
    );
  });

  afterEach(() => {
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
  });

  describe('Consumo del token de verificación', () => {
    it('consume el token y verifica al usuario dentro de una transacción', async () => {
      await expect(verifyEmail(validToken)).resolves.toBeUndefined();

      expect(mocks.transaction).toHaveBeenCalledTimes(1);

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

      expect(mocks.consumeVerification).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: 'verification-1',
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
    });
  });
});
