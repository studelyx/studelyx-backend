import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { readRefreshCookie, REFRESH_COOKIE_NAME, refreshCookieOptions } from './auth.config.js';
import { AuthError } from './auth.errors.js';
import {
  authenticateAccessToken,
  enforceAuthRateLimit,
  getAuthClientIp,
} from './auth.middleware.js';
import { revokeAuthSession, revokeAuthSessionByRefreshToken } from './auth.session.js';

export const logoutController: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const origin = req.headers.origin;
    const refreshToken = readRefreshCookie(req.headers.cookie);

    // Las solicitudes mediante cookie requieren un origen autorizado.
    // Las solicitudes Bearer sin cookie pueden proceder de clientes HTTP
    // que no envían Origin.
    if (origin !== env.FRONTEND_URL && (origin !== undefined || refreshToken !== undefined)) {
      throw new AuthError(
        403,
        'ORIGIN_NOT_ALLOWED',
        'El origen de la solicitud no está autorizado.',
      );
    }

    if (refreshToken === null) {
      res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions);

      throw new AuthError(
        401,
        'UNAUTHORIZED',
        'La sesión no es válida o ha vencido. Inicia sesión nuevamente.',
      );
    }

    if (refreshToken !== undefined) {
      // La cookie identifica la sesión del navegador.
      // No necesitamos emitir ni validar otro access token.
      const clientIp = getAuthClientIp(req);

      await enforceAuthRateLimit(res, 'logoutIp', [clientIp]);

      await revokeAuthSessionByRefreshToken(refreshToken);
    } else {
      // Conservamos la compatibilidad con clientes que utilizan
      // exclusivamente un access token válido.
      const identity = await authenticateAccessToken(req.headers.authorization);

      await revokeAuthSession(identity.userId, identity.sessionId);
    }

    // No eliminamos la cookie si falla la revocación o el rate limiter.
    res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions);

    res.status(204).end();
  } catch (error) {
    next(error);
  }
};
