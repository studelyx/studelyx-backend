import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { sendEmail } from '../../services/email.service.js';
import { AuthError } from './auth.errors.js';
import { hashPassword } from './auth.password.js';
import { passwordSchema } from './auth.schemas.js';
import { createOpaqueToken, hashOpaqueToken } from './auth.tokens.js';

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

type PasswordResetAccount = {
  isActive: boolean;
  emailVerifiedAt: Date | null;
  passwordHash: string | null;
};

type LockedPasswordResetUser = PasswordResetAccount & {
  id: string;
  email: string;
};

function invalidPasswordResetToken(): AuthError {
  return new AuthError(
    400,
    'INVALID_PASSWORD_RESET_TOKEN',
    'El enlace de recuperación no es válido, ya fue utilizado o ha vencido.',
  );
}

function isEligibleForPasswordReset(account: PasswordResetAccount): boolean {
  return account.isActive && account.emailVerifiedAt !== null && Boolean(account.passwordHash);
}

export async function resetPassword(token: unknown, newPassword: unknown): Promise<void> {
  const tokenHash = hashOpaqueToken(token);

  if (!tokenHash) {
    throw invalidPasswordResetToken();
  }

  const validatedPassword = passwordSchema.parse(newPassword);

  // Descartamos solicitudes inválidas antes de realizar el cálculo de Argon2id.
  // Esta consulta preliminar no autoriza por sí sola el cambio de contraseña.
  const candidate = await prisma.passwordResetToken.findUnique({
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

  if (
    !candidate ||
    candidate.usedAt !== null ||
    candidate.expiresAt.getTime() <= Date.now() ||
    !isEligibleForPasswordReset(candidate.user)
  ) {
    throw invalidPasswordResetToken();
  }

  // Argon2id se ejecuta fuera de la transacción para evitar mantener
  // bloqueada la cuenta durante una operación costosa.
  const newPasswordHash = await hashPassword(validatedPassword);

  const notificationEmail = await prisma.$transaction(
    async (transaction) => {
      // El usuario es el punto común de coordinación con la creación
      // de sesiones y la emisión de otros enlaces de recuperación.
      const [lockedUser] = await transaction.$queryRaw<LockedPasswordResetUser[]>`
        SELECT "id", "email", "isActive", "emailVerifiedAt", "passwordHash"
        FROM "public"."User"
        WHERE "id" = ${candidate.userId}
        FOR UPDATE
      `;

      if (!lockedUser || !isEligibleForPasswordReset(lockedUser)) {
        throw invalidPasswordResetToken();
      }

      // El token pudo vencer o ser consumido mientras calculábamos
      // la huella o esperábamos adquirir el bloqueo del usuario.
      const now = new Date(Date.now());

      const consumed = await transaction.passwordResetToken.updateMany({
        where: {
          id: candidate.id,
          userId: lockedUser.id,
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

      if (consumed.count !== 1) {
        throw invalidPasswordResetToken();
      }

      await transaction.user.update({
        where: {
          id: lockedUser.id,
        },
        data: {
          passwordHash: newPasswordHash,
        },
        select: {
          id: true,
        },
      });

      // Todos los demás enlaces pendientes dejan de ser utilizables.
      // El token autorizado ya fue consumido en la operación anterior.
      await transaction.passwordResetToken.updateMany({
        where: {
          userId: lockedUser.id,
          usedAt: null,
        },
        data: {
          usedAt: now,
        },
      });

      // La revocación forma parte de la misma transacción que el cambio
      // de contraseña y alcanza todas las sesiones anteriores del usuario.
      await transaction.authSession.updateMany({
        where: {
          userId: lockedUser.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      return lockedUser.email;
    },
    {
      isolationLevel: 'ReadCommitted',
    },
  );

  // El cambio ya fue confirmado en PostgreSQL.
  // Un fallo de notificación no debe revertirlo ni provocar un reintento.
  try {
    await sendEmail({
      to: notificationEmail,
      subject: 'Tu contraseña de Studelyx fue cambiada',
      text: [
        'La contraseña de tu cuenta de Studelyx fue cambiada correctamente.',
        '',
        'Por seguridad, se cerraron las sesiones anteriores de tu cuenta.',
        '',
        'Si realizaste este cambio, puedes iniciar sesión con tu nueva contraseña.',
        '',
        'Si no reconoces esta operación, solicita una nueva recuperación de contraseña',
        'y revisa la seguridad de tu correo electrónico.',
      ].join('\n'),
    });
  } catch {
    console.error('No se pudo enviar la notificación de cambio de contraseña.');
  }
}
