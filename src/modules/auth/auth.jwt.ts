import { Buffer } from 'node:buffer';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AuthError } from './auth.errors.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

const configurationSchema = z.object({
  secret: z
    .string()
    .refine(
      (value) => Buffer.byteLength(value, 'utf8') >= 32,
      'El secreto JWT debe tener al menos 32 bytes.',
    ),
  issuer: z.string().min(1),
  audience: z.string().min(1),
});

const identitySchema = z.object({
  userId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
});

const claimsSchema = z.object({
  sub: z.string().min(1).max(128),
  sid: z.string().min(1).max(128),
  exp: z.number().int().positive(),
  iat: z.number().int().nonnegative(),
});

type AccessTokenConfiguration = z.infer<typeof configurationSchema>;

export function createAccessTokenService(configuration: AccessTokenConfiguration) {
  const config = configurationSchema.parse(configuration);

  function issue(userId: string, sessionId: string) {
    const identity = identitySchema.parse({
      userId,
      sessionId,
    });

    const accessToken = jwt.sign(
      {
        sid: identity.sessionId,
      },
      config.secret,
      {
        algorithm: 'HS256',
        subject: identity.userId,
        issuer: config.issuer,
        audience: config.audience,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      },
    );

    return {
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      tokenType: 'Bearer' as const,
    };
  }

  function verify(token: string) {
    try {
      if (typeof token !== 'string' || token.length > 8192) {
        throw new Error('Formato de token inválido.');
      }

      const payload = jwt.verify(token, config.secret, {
        algorithms: ['HS256'],
        issuer: config.issuer,
        audience: config.audience,
      });

      const claims = claimsSchema.parse(payload);

      return {
        userId: claims.sub,
        sessionId: claims.sid,
      };
    } catch {
      throw new AuthError(
        401,
        'UNAUTHORIZED',
        'La sesión no es válida o ha vencido. Inicia sesión nuevamente.',
      );
    }
  }

  return {
    issue,
    verify,
  };
}
