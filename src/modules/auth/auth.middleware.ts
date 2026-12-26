import type { Request, RequestHandler, Response } from 'express';
import { resolveClientIp } from '../../config/client-ip.js';
import { getAccessTokenService } from './auth.config.js';
import { AuthError } from './auth.errors.js';
import { consumeAuthRateLimit, type AuthRateLimitPolicy } from './auth.rate-limit.js';
import { requireAuthSession } from './auth.session.js';

type IpRateLimitPolicy =
  | 'loginIp'
  | 'registerIp'
  | 'verifyEmailIp'
  | 'resendVerificationIp'
  | 'forgotPasswordIp'
  | 'resetPasswordIp';

export function getAuthClientIp(req: Request): string {
  const clientIp = resolveClientIp(req);

  if (!clientIp) {
    throw new AuthError(
      503,
      'SERVICE_UNAVAILABLE',
      'El servicio de autenticación no está disponible temporalmente.',
    );
  }

  return clientIp;
}

export async function enforceAuthRateLimit(
  res: Response,
  policy: AuthRateLimitPolicy,
  identifiers: readonly string[],
): Promise<void> {
  const result = await consumeAuthRateLimit(policy, identifiers);

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));

    throw new AuthError(
      429,
      'RATE_LIMIT_EXCEEDED',
      'Demasiadas solicitudes. Inténtalo nuevamente más tarde.',
    );
  }
}

export function rateLimitByIp(policy: IpRateLimitPolicy): RequestHandler {
  return async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');

    try {
      const clientIp = getAuthClientIp(req);

      await enforceAuthRateLimit(res, policy, [clientIp]);

      next();
    } catch (error) {
      next(error);
    }
  };
}

export async function authenticateAccessToken(authorization: string | undefined) {
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  const token = match?.[1];

  if (!token) {
    throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
  }

  const accessTokens = getAccessTokenService();
  const identity = accessTokens.verify(token);

  await requireAuthSession(identity.userId, identity.sessionId);

  return identity;
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const identity = await authenticateAccessToken(req.headers.authorization);

    res.locals.auth = identity;

    next();
  } catch (error) {
    next(error);
  }
};
