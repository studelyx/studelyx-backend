import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email.service.js';
import { createOpaqueToken } from './auth.tokens.js';

const PASSWORD_RESET_DURATION_MS = 30 * 60 * 1000;

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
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

  // No revelamos si existe una cuenta elegible.
  if (!user || !user.isActive || !user.emailVerifiedAt || !user.passwordHash) {
    return;
  }

  try {
    const prepared = await prisma.$transaction(async (transaction) => {
      // Coordinamos la generación de tokens con futuras operaciones
      // de restablecimiento de contraseña sobre el mismo usuario.
      const [lockedUser] = await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "public"."User"
        WHERE "id" = ${user.id}
          AND "email" = ${email}
          AND "isActive" = TRUE
          AND "emailVerifiedAt" IS NOT NULL
          AND "passwordHash" IS NOT NULL
          AND "passwordHash" <> ''
        FOR UPDATE
      `;

      if (!lockedUser) {
        return null;
      }

      const { token, tokenHash } = createOpaqueToken();

      const resetUrl = new URL('/reset-password', env.FRONTEND_URL);

      resetUrl.searchParams.set('token', token);

      const reset = await transaction.passwordResetToken.create({
        data: {
          userId: lockedUser.id,
          tokenHash,
          expiresAt: new Date(Date.now() + PASSWORD_RESET_DURATION_MS),
        },
        select: {
          id: true,
        },
      });

      return {
        id: reset.id,
        link: resetUrl.toString(),
      };
    });

    if (!prepared) {
      return;
    }

    try {
      await sendEmail({
        to: user.email,
        subject: 'Restablece tu contraseña en Studelyx',
        text: [
          'Se solicitó restablecer la contraseña de tu cuenta en Studelyx.',
          '',
          'Si tú realizaste esta solicitud, abre este enlace:',
          prepared.link,
          '',
          'El enlace vence en 30 minutos y solo puede utilizarse una vez.',
          '',
          'Si no realizaste esta solicitud, ignora el mensaje. Tu contraseña no ha cambiado.',
        ].join('\n'),
      });
    } catch {
      // Retiramos únicamente el token cuyo envío no pudo confirmarse.
      // Los demás enlaces mantienen su vigencia original.
      try {
        await prisma.passwordResetToken.deleteMany({
          where: {
            id: prepared.id,
            usedAt: null,
          },
        });
      } catch {
        console.error('No se pudo retirar un token de recuperación tras un fallo de envío.');
      }

      console.error('No se pudo completar el envío de recuperación.');
    }
  } catch {
    // Evitamos que un fallo al preparar el token revele
    // que existe una cuenta elegible asociada al correo.
    console.error('No se pudo preparar la recuperación de contraseña.');
  }
}
