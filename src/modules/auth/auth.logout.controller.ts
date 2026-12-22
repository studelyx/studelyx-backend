import type { RequestHandler } from 'express';
import { REFRESH_COOKIE_NAME, refreshCookieOptions } from './auth.config.js';
import { AuthError } from './auth.errors.js';
import { revokeAuthSession } from './auth.session.js';

export const logoutController: RequestHandler = async (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const identity = res.locals.auth as
      | {
          userId: string;
          sessionId: string;
        }
      | undefined;

    if (!identity) {
      throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
    }

    await revokeAuthSession(identity.userId, identity.sessionId);

    res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions);

    res.status(204).end();
  } catch (error) {
    next(error);
  }
};
