import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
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

async function deliverEmailVerification(user: VerificationUser | null): Promise<boolean> {
  if (!user || !user.isActive || user.emailVerifiedAt) {
    return false;
  }

  const { token, tokenHash } = createOpaqueToken();

  const expiresAt = new Date(Date.now() + VERIFICATION_DURATION_MS);

  const verificationUrl = new URL('/verify-email', env.FRONTEND_URL);

  verificationUrl.searchParams.set('token', token);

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
