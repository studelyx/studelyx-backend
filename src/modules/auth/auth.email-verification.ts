import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email.service.js';
import { AuthError } from './auth.errors.js';
import { createOpaqueToken, hashOpaqueToken } from './auth.tokens.js';

const VERIFICATION_DURATION_MS = 30 * 60 * 1000;

function invalidVerificationToken() {
  return new AuthError(
    400,
    'INVALID_VERIFICATION_TOKEN',
    'El enlace no es válido, ya fue utilizado o ha vencido.',
  );
}

export async function sendEmailVerification(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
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

  if (!user || !user.isActive || user.emailVerifiedAt) {
    return;
  }

  const { token, tokenHash } = createOpaqueToken();

  const expiresAt = new Date(Date.now() + VERIFICATION_DURATION_MS);

  const verification = await prisma.emailVerificationToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
    select: {
      id: true,
    },
  });

  const verificationUrl = new URL('/verify-email', env.FRONTEND_URL);

  verificationUrl.searchParams.set('token', token);

  try {
    await sendEmail({
      to: user.email,
      subject: 'Confirma tu correo en Studelyx',
      text: [
        'Recibimos un registro en Studelyx con este correo.',
        '',
        'Si tú realizaste el registro, abre este enlace:',
        verificationUrl.toString(),
        '',
        'El enlace vence en 30 minutos y solo puede utilizarse una vez.',
        '',
        'Si no realizaste este registro, ignora el mensaje.',
      ].join('\n'),
    });
  } catch {
    // Retiramos el token cuyo envío no pudo confirmarse.
    try {
      await prisma.emailVerificationToken.deleteMany({
        where: {
          id: verification.id,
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

export async function verifyEmail(token: unknown): Promise<void> {
  const tokenHash = hashOpaqueToken(token);

  if (!tokenHash) {
    throw invalidVerificationToken();
  }

  await prisma.$transaction(async (transaction) => {
    const now = new Date();

    const verification = await transaction.emailVerificationToken.findUnique({
      where: {
        tokenHash,
      },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,
      },
    });

    if (!verification || verification.usedAt || verification.expiresAt <= now) {
      throw invalidVerificationToken();
    }

    // Solo una solicitud puede consumir este token.
    const consumed = await transaction.emailVerificationToken.updateMany({
      where: {
        id: verification.id,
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
      throw invalidVerificationToken();
    }

    const updated = await transaction.user.updateMany({
      where: {
        id: verification.userId,
        isActive: true,
        emailVerifiedAt: null,
      },
      data: {
        emailVerifiedAt: now,
      },
    });

    if (updated.count !== 1) {
      throw invalidVerificationToken();
    }
  });
}
