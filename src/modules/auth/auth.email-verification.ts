import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { sendEmail } from '../../services/email.service.js';
import { AuthError } from './auth.errors.js';
import { createOpaqueToken, hashOpaqueToken } from './auth.tokens.js';

const VERIFICATION_DURATION_MS = 30 * 60 * 1000;

const verificationUserSelect = {
  id: true,
  email: true,
  isActive: true,
  emailVerifiedAt: true,
} as const;

type VerificationUser = {
  id: string;
  email: string;
  isActive: boolean;
  emailVerifiedAt: Date | null;
};

function invalidVerificationToken() {
  return new AuthError(
    400,
    'INVALID_VERIFICATION_TOKEN',
    'El enlace no es válido, ya fue utilizado o ha vencido.',
  );
}

async function lockPendingUser(transaction: Prisma.TransactionClient, userId: string) {
  const [user] = await transaction.$queryRaw<VerificationUser[]>`
    SELECT "id", "email", "isActive", "emailVerifiedAt"
    FROM "public"."User"
    WHERE "id" = ${userId}
    FOR UPDATE
  `;

  if (!user || !user.isActive || user.emailVerifiedAt !== null) {
    return null;
  }

  return user;
}

async function deliverEmailVerification(user: VerificationUser | null): Promise<boolean> {
  if (!user || !user.isActive || user.emailVerifiedAt) {
    return false;
  }

  const prepared = await prisma.$transaction(
    async (transaction) => {
      const lockedUser = await lockPendingUser(transaction, user.id);

      if (!lockedUser || lockedUser.email !== user.email) {
        return null;
      }

      const { token, tokenHash } = createOpaqueToken();
      const verification = await transaction.emailVerificationToken.create({
        data: {
          userId: lockedUser.id,
          tokenHash,
          expiresAt: new Date(Date.now() + VERIFICATION_DURATION_MS),
        },
        select: {
          id: true,
        },
      });

      return { id: verification.id, token };
    },
    { isolationLevel: 'ReadCommitted' },
  );

  if (!prepared) {
    return false;
  }

  const verificationUrl = new URL('/verify-email', env.FRONTEND_URL);

  verificationUrl.searchParams.set('token', prepared.token);

  try {
    await sendEmail({
      to: user.email,
      subject: 'Confirma tu correo en Studelyx',
      text: [
        'Se solicitó verificar este correo electrónico en Studelyx.',
        '',
        'Si tú realizaste esta solicitud, abre este enlace:',
        verificationUrl.toString(),
        '',
        'El enlace vence en 30 minutos y solo puede utilizarse una vez.',
        '',
        'Si no realizaste esta solicitud, ignora el mensaje.',
      ].join('\n'),
    });

    return true;
  } catch {
    // Retiramos únicamente el token cuyo envío no pudo confirmarse.
    // Los enlaces anteriores conservan su vigencia original.
    try {
      await prisma.emailVerificationToken.deleteMany({
        where: {
          id: prepared.id,
          usedAt: null,
        },
      });
    } catch {
      console.error('No se pudo retirar un token de verificación tras un fallo de envío.');
    }

    throw new AuthError(
      503,
      'EMAIL_DELIVERY_UNAVAILABLE',
      'No se pudo enviar el correo de verificación. Inténtalo más tarde.',
    );
  }
}

export async function sendEmailVerification(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: verificationUserSelect,
  });

  return deliverEmailVerification(user);
}

export async function resendEmailVerification(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: {
      email,
    },
    select: verificationUserSelect,
  });

  try {
    await deliverEmailVerification(user);
  } catch {
    // El resultado del envío no debe revelar si existe una cuenta
    // elegible asociada al correo solicitado.
    console.error('No se pudo completar el reenvío de verificación.');
  }
}

export async function verifyEmail(token: unknown): Promise<void> {
  const tokenHash = hashOpaqueToken(token);

  if (!tokenHash) {
    throw invalidVerificationToken();
  }

  await prisma.$transaction(
    async (transaction) => {
      // Esta lectura identifica la cuenta sin bloquear primero la fila del token.
      const verification = await transaction.emailVerificationToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (!verification || verification.usedAt || verification.expiresAt.getTime() <= Date.now()) {
        throw invalidVerificationToken();
      }

      const user = await lockPendingUser(transaction, verification.userId);

      if (!user) {
        throw invalidVerificationToken();
      }

      const now = new Date();

      if (verification.expiresAt <= now) {
        throw invalidVerificationToken();
      }

      const consumed = await transaction.emailVerificationToken.updateMany({
        where: {
          id: verification.id,
          userId: user.id,
          tokenHash,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw invalidVerificationToken();
      }

      const updated = await transaction.user.updateMany({
        where: {
          id: user.id,
          isActive: true,
          emailVerifiedAt: null,
        },
        data: { emailVerifiedAt: now },
      });

      if (updated.count !== 1) {
        throw invalidVerificationToken();
      }

      await transaction.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });

      // Una escritura posterior al bloqueo del usuario también puede haber esperado.
      if (verification.expiresAt.getTime() <= Date.now()) {
        throw invalidVerificationToken();
      }
    },
    { isolationLevel: 'ReadCommitted' },
  );
}
